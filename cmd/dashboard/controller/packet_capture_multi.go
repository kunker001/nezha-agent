package controller

import (
	"archive/zip"
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/goccy/go-json"
	"github.com/gorilla/websocket"
	"github.com/hashicorp/go-uuid"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/packetcapture"
	"github.com/nezhahq/nezha/pkg/websocketx"
	pb "github.com/nezhahq/nezha/proto"
	"github.com/nezhahq/nezha/service/rpc"
)

const (
	multiCaptureStoppedRetention  = 30 * time.Minute
	multiCaptureBroadcastInterval = 200 * time.Millisecond
)

type multiCaptureWSMessage struct {
	Type  string                            `json:"type"`
	Data  *packetcapture.MultiCaptureStatus `json:"data,omitempty"`
	Error string                            `json:"error,omitempty"`
}

type multiCaptureClientFile struct {
	target   packetcapture.MultiCaptureClientTarget
	fileName string
	filePath string

	mu           sync.Mutex
	file         *os.File
	writer       *bufio.Writer
	headerDone   bool
	packets      int64
	bytes        int64
	fileSize     int64
	lastPacketAt time.Time
}

type multiCaptureSession struct {
	ID         string
	ServerID   uint64
	ServerName string
	UserID     uint64
	Port       int
	MatchMode  string
	Config     packetcapture.MultiCaptureConfig
	Command    string
	TempDir    string

	clients      []*multiCaptureClientFile
	clientsByKey map[string]*multiCaptureClientFile
	endpointMap  map[string]*multiCaptureClientFile
	ipMap        map[string]*multiCaptureClientFile

	mu           sync.RWMutex
	pcapHeader   *packetcapture.GlobalHeader
	running      bool
	totalPackets int64
	totalBytes   int64
	startTime    time.Time
	agentIo      io.ReadWriteCloser
	stopFlag     bool
	stopped      bool
	stopErr      string
	cleanupTimer *time.Timer
	stopOnce     sync.Once
	doneInit     sync.Once
	doneOnce     sync.Once
	doneCh       chan struct{}

	subMu       sync.Mutex
	subscribers map[chan multiCaptureWSMessage]struct{}

	manager *multiCaptureSessionManager
}

type multiCaptureSessionManager struct {
	mu       sync.RWMutex
	sessions map[string]*multiCaptureSession
}

var globalMultiCaptureSessions = &multiCaptureSessionManager{
	sessions: make(map[string]*multiCaptureSession),
}

func (m *multiCaptureSessionManager) get(id string) *multiCaptureSession {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.sessions[id]
}

func (m *multiCaptureSessionManager) add(s *multiCaptureSession) {
	m.mu.Lock()
	m.sessions[s.ID] = s
	m.mu.Unlock()
}

func (m *multiCaptureSessionManager) remove(id string) {
	m.mu.Lock()
	s := m.sessions[id]
	delete(m.sessions, id)
	m.mu.Unlock()
	if s != nil && s.TempDir != "" {
		_ = os.RemoveAll(s.TempDir)
	}
}

func (m *multiCaptureSessionManager) activeCountForUser(userID uint64) int {
	m.mu.RLock()
	defer m.mu.RUnlock()
	count := 0
	for _, s := range m.sessions {
		if s.UserID == userID && s.isRunning() {
			count++
		}
	}
	return count
}

func (s *multiCaptureSession) isRunning() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.running && !s.stopFlag && !s.stopped
}

func (s *multiCaptureSession) isStopRequested() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.stopFlag || s.stopped
}

func (s *multiCaptureSession) waitDone() <-chan struct{} {
	s.doneInit.Do(func() {
		s.doneCh = make(chan struct{})
	})
	return s.doneCh
}

func (s *multiCaptureSession) markDone() {
	_ = s.waitDone()
	s.doneOnce.Do(func() {
		close(s.doneCh)
	})
}

func (s *multiCaptureSession) subscribe() (chan multiCaptureWSMessage, func()) {
	ch := make(chan multiCaptureWSMessage, 32)
	s.subMu.Lock()
	s.subscribers[ch] = struct{}{}
	s.subMu.Unlock()
	return ch, func() {
		s.subMu.Lock()
		if _, ok := s.subscribers[ch]; ok {
			delete(s.subscribers, ch)
			close(ch)
		}
		s.subMu.Unlock()
	}
}

func (s *multiCaptureSession) broadcast(msg multiCaptureWSMessage) {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	for ch := range s.subscribers {
		select {
		case ch <- msg:
		default:
		}
	}
}

func (s *multiCaptureSession) snapshotStatus() *packetcapture.MultiCaptureStatus {
	s.mu.RLock()
	elapsed := 0.0
	if !s.startTime.IsZero() && (s.running || s.totalPackets > 0) {
		elapsed = time.Since(s.startTime).Seconds()
		if elapsed < 0.1 {
			elapsed = 0.1
		}
	}
	status := &packetcapture.MultiCaptureStatus{
		SessionID:    s.ID,
		ServerID:     s.ServerID,
		ServerName:   s.ServerName,
		Port:         s.Port,
		MatchMode:    s.MatchMode,
		Running:      s.running && !s.stopped && !s.stopFlag,
		TotalPackets: s.totalPackets,
		TotalBytes:   s.totalBytes,
		ElapsedSec:   elapsed,
		Command:      s.Command,
		Error:        s.stopErr,
		Clients:      make([]packetcapture.MultiClientCaptureStats, len(s.clients)),
	}
	s.mu.RUnlock()

	for i, cf := range s.clients {
		cf.mu.Lock()
		pps := 0.0
		if elapsed > 0 && cf.packets > 0 {
			pps = float64(cf.packets) / elapsed
		}
		lastAt := ""
		if !cf.lastPacketAt.IsZero() {
			lastAt = cf.lastPacketAt.Format("15:04:05")
		}
		status.Clients[i] = packetcapture.MultiClientCaptureStats{
			Key:           cf.target.Key,
			RemoteIP:      cf.target.RemoteIP,
			RemotePort:    cf.target.RemotePort,
			FileName:      cf.fileName,
			Packets:       cf.packets,
			Bytes:         cf.bytes,
			FileSize:      cf.fileSize,
			PacketsPerSec: pps,
			LastPacketAt:  lastAt,
		}
		cf.mu.Unlock()
	}
	return status
}

func (s *multiCaptureSession) writePacketToClient(cf *multiCaptureClientFile, pcapHeaderRaw [24]byte, recHdr [16]byte, data []byte, ts time.Time, origLen int) error {
	cf.mu.Lock()
	defer cf.mu.Unlock()

	if cf.file == nil {
		f, err := os.Create(cf.filePath)
		if err != nil {
			return err
		}
		cf.file = f
		cf.writer = bufio.NewWriterSize(f, 32*1024)
	}
	if !cf.headerDone {
		if _, err := cf.writer.Write(pcapHeaderRaw[:]); err != nil {
			return err
		}
		cf.headerDone = true
		cf.fileSize += int64(len(pcapHeaderRaw))
	}
	if _, err := cf.writer.Write(recHdr[:]); err != nil {
		return err
	}
	if _, err := cf.writer.Write(data); err != nil {
		return err
	}
	cf.packets++
	cf.bytes += int64(origLen)
	cf.fileSize += int64(len(recHdr) + len(data))
	cf.lastPacketAt = ts
	return nil
}

func (s *multiCaptureSession) flushAndCloseClientFiles() {
	for _, cf := range s.clients {
		cf.mu.Lock()
		if cf.writer != nil {
			_ = cf.writer.Flush()
		}
		if cf.file != nil {
			_ = cf.file.Close()
			cf.file = nil
			cf.writer = nil
		}
		cf.mu.Unlock()
	}
}

func (s *multiCaptureSession) matchClient(srcIP string, srcPort uint16, dstIP string, dstPort uint16) *multiCaptureClientFile {
	var peerIP string
	var peerPort uint16
	if int(dstPort) == s.Port {
		peerIP = srcIP
		peerPort = srcPort
	} else if int(srcPort) == s.Port {
		peerIP = dstIP
		peerPort = dstPort
	} else {
		return nil
	}
	if s.MatchMode == "ip" {
		return s.ipMap[peerIP]
	}
	return s.endpointMap[fmt.Sprintf("%s|%d", peerIP, peerPort)]
}

func (s *multiCaptureSession) stop() {
	s.stopOnce.Do(func() {
		s.mu.Lock()
		s.stopFlag = true
		s.running = false
		agentIo := s.agentIo
		s.mu.Unlock()

		if agentIo != nil {
			_, _ = agentIo.Write([]byte{0x00, 0x03})
			time.AfterFunc(100*time.Millisecond, func() {
				_ = agentIo.Close()
				if rpc.NezhaHandlerSingleton != nil {
					_ = rpc.NezhaHandlerSingleton.CloseStream(s.ID)
				}
			})
		} else {
			if rpc.NezhaHandlerSingleton != nil {
				_ = rpc.NezhaHandlerSingleton.CloseStream(s.ID)
			}
			s.finish(nil)
		}
	})
}

func (s *multiCaptureSession) finish(err error) {
	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		s.markDone()
		return
	}
	s.stopped = true
	s.stopFlag = true
	s.running = false
	if err != nil {
		s.stopErr = err.Error()
	}
	agentIo := s.agentIo
	s.agentIo = nil
	if s.cleanupTimer != nil {
		s.cleanupTimer.Stop()
	}
	s.cleanupTimer = time.AfterFunc(multiCaptureStoppedRetention, func() {
		if s.manager != nil {
			s.manager.remove(s.ID)
		}
	})
	s.mu.Unlock()

	if agentIo != nil {
		_ = agentIo.Close()
	}
	if rpc.NezhaHandlerSingleton != nil {
		_ = rpc.NezhaHandlerSingleton.CloseStream(s.ID)
	}

	s.flushAndCloseClientFiles()

	msg := multiCaptureWSMessage{
		Type: "stopped",
		Data: s.snapshotStatus(),
	}
	if err != nil {
		msg.Error = err.Error()
	}
	s.broadcast(msg)
	s.markDone()
}

func (s *multiCaptureSession) runPump(agentIo io.ReadWriteCloser, ptyScript string) {
	_ = s.waitDone()
	s.mu.Lock()
	if s.stopFlag || s.stopped {
		s.mu.Unlock()
		_ = agentIo.Close()
		s.finish(nil)
		return
	}
	s.agentIo = agentIo
	s.mu.Unlock()

	cmdBytes := append([]byte{0x00}, []byte(ptyScript)...)
	if _, err := agentIo.Write(cmdBytes); err != nil {
		s.finish(fmt.Errorf("failed to start remote tcpdump: %w", err))
		return
	}

	stopFlusher := make(chan struct{})
	flusherDone := make(chan struct{})
	go func() {
		defer close(flusherDone)
		ticker := time.NewTicker(multiCaptureBroadcastInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if s.isStopRequested() {
					return
				}
				st := s.snapshotStatus()
				if !st.Running {
					return
				}
				s.broadcast(multiCaptureWSMessage{Type: "status", Data: st})
			case <-stopFlusher:
				return
			}
		}
	}()
	stopFlushOnce := sync.OnceFunc(func() {
		close(stopFlusher)
		<-flusherDone
	})
	defer stopFlushOnce()

	framed := packetcapture.NewFramedBase64Stream(agentIo)
	sr, err := packetcapture.NewStreamReader(framed)
	if err != nil {
		if s.isStopRequested() {
			stopFlushOnce()
			s.finish(nil)
			return
		}
		time.Sleep(150 * time.Millisecond)
		if stderr := framed.TrailingStderr(); stderr != "" {
			stopFlushOnce()
			s.finish(fmt.Errorf("tcpdump error: %s", stderr))
			return
		}
		stopFlushOnce()
		s.finish(err)
		return
	}

	s.mu.Lock()
	hdrCopy := sr.Header
	s.pcapHeader = &hdrCopy
	s.mu.Unlock()

	for {
		if s.isStopRequested() {
			stopFlushOnce()
			s.finish(nil)
			return
		}
		recHdr, data, ts, origLen, rerr := sr.ReadNextRaw()
		if rerr != nil {
			stopFlushOnce()
			if s.isStopRequested() || errors.Is(rerr, io.EOF) || errors.Is(rerr, io.ErrUnexpectedEOF) {
				s.finish(nil)
			} else {
				s.finish(rerr)
			}
			return
		}
		if s.isStopRequested() {
			stopFlushOnce()
			s.finish(nil)
			return
		}

		srcIP, srcPort, dstIP, dstPort, ok := packetcapture.ExtractTCPEndpoints(hdrCopy.LinkType, data)
		if !ok {
			continue
		}
		cf := s.matchClient(srcIP, srcPort, dstIP, dstPort)
		if cf == nil {
			continue
		}

		if werr := s.writePacketToClient(cf, hdrCopy.Raw, recHdr, data, ts, origLen); werr != nil {
			stopFlushOnce()
			s.finish(fmt.Errorf("failed writing client capture file: %w", werr))
			return
		}

		s.mu.Lock()
		s.totalPackets++
		s.totalBytes += int64(origLen)
		s.mu.Unlock()
	}
}

func newMultiCaptureSession(id string, serverID uint64, serverName string, userID uint64, cfg packetcapture.MultiCaptureConfig, command string, manager *multiCaptureSessionManager) (*multiCaptureSession, error) {
	tempDir, err := os.MkdirTemp("", "nzcap-multi-*")
	if err != nil {
		return nil, fmt.Errorf("failed to create capture temp dir: %w", err)
	}

	tsStamp := time.Now().Format("20060102_150405")
	clients := make([]*multiCaptureClientFile, 0, len(cfg.Clients))
	clientsByKey := make(map[string]*multiCaptureClientFile, len(cfg.Clients))
	endpointMap := make(map[string]*multiCaptureClientFile, len(cfg.Clients))
	ipMap := make(map[string]*multiCaptureClientFile, len(cfg.Clients))

	for _, target := range cfg.Clients {
		fileName := fmt.Sprintf("tcp_s%d_p%d_%s_%s.pcap", serverID, cfg.Port, target.Key, tsStamp)
		cf := &multiCaptureClientFile{
			target:   target,
			fileName: fileName,
			filePath: filepath.Join(tempDir, fileName),
		}
		clients = append(clients, cf)
		clientsByKey[target.Key] = cf
		if cfg.MatchMode == "ip" {
			ipMap[target.RemoteIP] = cf
		} else {
			endpointMap[fmt.Sprintf("%s|%d", target.RemoteIP, target.RemotePort)] = cf
		}
	}

	return &multiCaptureSession{
		ID:           id,
		ServerID:     serverID,
		ServerName:   serverName,
		UserID:       userID,
		Port:         cfg.Port,
		MatchMode:    cfg.MatchMode,
		Config:       cfg,
		Command:      command,
		TempDir:      tempDir,
		clients:      clients,
		clientsByKey: clientsByKey,
		endpointMap:  endpointMap,
		ipMap:        ipMap,
		running:      true,
		startTime:    time.Now(),
		subscribers:  make(map[chan multiCaptureWSMessage]struct{}),
		manager:      manager,
	}, nil
}

func listCaptureTCPClients(c *gin.Context) (*packetcapture.TCPClientListResponse, error) {
	serverID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || serverID == 0 {
		return nil, errors.New("invalid server id")
	}
	port := 0
	if portStr := strings.TrimSpace(c.Query("port")); portStr != "" {
		parsedPort, pErr := strconv.Atoi(portStr)
		if pErr != nil || parsedPort < 0 || parsedPort > 65535 {
			return nil, errors.New("port must be between 1 and 65535")
		}
		port = parsedPort
	}

	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}

	script := packetcapture.BuildTCPClientsScript(port)
	res, err := execCaptureCommand(c.Request.Context(), server.ID, script, 15)
	if err != nil {
		return nil, fmt.Errorf("failed to list TCP clients: %w", err)
	}
	parsed := packetcapture.ParseTCPClientsOutput(res.Stdout, server.ID, server.Name, port)
	return &parsed, nil
}

func startMultiCapture(c *gin.Context) (*packetcapture.MultiCaptureStatus, error) {
	var cfg packetcapture.MultiCaptureConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		return nil, err
	}
	if err := packetcapture.NormalizeAndValidateMultiCaptureConfig(&cfg); err != nil {
		return nil, err
	}

	server, err := requireCaptureServerAccess(c, cfg.ServerID)
	if err != nil {
		return nil, err
	}

	uid := getUid(c)
	activeCount := globalCaptureSessions.activeCountForUser(uid) + globalMultiCaptureSessions.activeCountForUser(uid)
	if activeCount >= captureMaxActivePerUser {
		return nil, fmt.Errorf("maximum %d concurrent capture sessions reached", captureMaxActivePerUser)
	}

	releaseControl, controlErr := beginServerControl(c, server.ID)
	if controlErr != nil {
		return nil, controlErr
	}
	defer releaseControl()

	envRes, err := execCaptureCommand(c.Request.Context(), server.ID, packetcapture.EnvDetectScript, 15)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect server environment: %w", err)
	}
	env := packetcapture.ParseEnvOutput(envRes.Stdout, server.ID, server.Name)
	if !env.HasTcpdump {
		return nil, errors.New("tcpdump is not installed on target server; please install it first")
	}

	streamID, err := uuid.GenerateUUID()
	if err != nil {
		return nil, err
	}
	if err := rpc.NezhaHandlerSingleton.CreateStreamWithPurpose(streamID, uid, server.ID, rpc.PurposeTerminal); err != nil {
		return nil, err
	}

	baseCmd, displayCmd := packetcapture.BuildMultiTcpdumpCommand(cfg, env)
	errFile := fmt.Sprintf("/tmp/nzcap_multi_%s.err", strings.ReplaceAll(streamID, "-", "")[:12])
	ptyScript := packetcapture.BuildPTYCaptureScript(baseCmd, errFile)

	session, err := newMultiCaptureSession(streamID, server.ID, server.Name, uid, cfg, displayCmd, globalMultiCaptureSessions)
	if err != nil {
		_ = rpc.NezhaHandlerSingleton.CloseStream(streamID)
		return nil, err
	}
	globalMultiCaptureSessions.add(session)

	terminalData, err := json.Marshal(&model.TerminalTask{StreamID: streamID})
	if err != nil {
		session.finish(err)
		return nil, err
	}
	if err := server.SendTask(&pb.Task{
		Type: model.TaskTypeTerminalGRPC,
		Data: string(terminalData),
	}); err != nil {
		session.finish(err)
		return nil, err
	}

	go func() {
		agentIo, ok := rpc.NezhaHandlerSingleton.WaitForAgent(context.Background(), streamID, captureAgentAttachTimeout)
		if !ok || agentIo == nil {
			session.finish(errors.New("agent did not attach capture stream in time"))
			return
		}
		session.runPump(agentIo, ptyScript)
	}()

	return session.snapshotStatus(), nil
}

func getAuthorizedMultiCaptureSession(c *gin.Context) (*multiCaptureSession, error) {
	sessionID := c.Param("id")
	session := globalMultiCaptureSessions.get(sessionID)
	if session == nil {
		return nil, errors.New("multi-capture session not found")
	}
	if !callerIsAdmin(c) && session.UserID != getUid(c) {
		return nil, captureLocalizedErr("permission denied")
	}
	return session, nil
}

func stopMultiCapture(c *gin.Context) (*packetcapture.MultiCaptureStatus, error) {
	session, err := getAuthorizedMultiCaptureSession(c)
	if err != nil {
		return nil, err
	}
	session.stop()
	select {
	case <-session.waitDone():
	case <-time.After(250 * time.Millisecond):
	}
	st := session.snapshotStatus()
	st.Running = false
	return st, nil
}

func getMultiCaptureStatus(c *gin.Context) (*packetcapture.MultiCaptureStatus, error) {
	session, err := getAuthorizedMultiCaptureSession(c)
	if err != nil {
		return nil, err
	}
	return session.snapshotStatus(), nil
}

func snapshotClientFileSize(cf *multiCaptureClientFile) (int64, int64) {
	cf.mu.Lock()
	defer cf.mu.Unlock()
	if cf.writer != nil {
		_ = cf.writer.Flush()
	}
	return cf.packets, cf.fileSize
}

func exportCaptureMultiClientPcap(c *gin.Context) (any, error) {
	session, err := getAuthorizedMultiCaptureSession(c)
	if err != nil {
		return nil, err
	}
	clientKey := c.Param("clientKey")
	cf := session.clientsByKey[clientKey]
	if cf == nil {
		return nil, errors.New("client target not found in session")
	}

	pkts, snapSize := snapshotClientFileSize(cf)
	if pkts == 0 || snapSize == 0 {
		return nil, errors.New("no captured packets available for this client yet")
	}

	f, err := os.Open(cf.filePath)
	if err != nil {
		return nil, fmt.Errorf("failed to open client capture file: %w", err)
	}
	defer f.Close()

	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, cf.fileName))
	c.Header("Content-Type", "application/vnd.tcpdump.pcap")
	c.Header("Content-Length", strconv.FormatInt(snapSize, 10))
	c.Status(http.StatusOK)
	_, _ = io.CopyN(c.Writer, f, snapSize)
	return nil, errNoop
}

func exportCaptureMultiAllZip(c *gin.Context) (any, error) {
	session, err := getAuthorizedMultiCaptureSession(c)
	if err != nil {
		return nil, err
	}

	type zipTarget struct {
		cf       *multiCaptureClientFile
		snapSize int64
	}
	var targets []zipTarget
	for _, cf := range session.clients {
		pkts, snapSize := snapshotClientFileSize(cf)
		if pkts > 0 && snapSize > 0 {
			targets = append(targets, zipTarget{cf: cf, snapSize: snapSize})
		}
	}
	if len(targets) == 0 {
		return nil, errors.New("no captured packets available to export")
	}

	zipName := fmt.Sprintf("tcp_multi_s%d_p%d_%s.zip", session.ServerID, session.Port, time.Now().Format("20060102_150405"))
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, zipName))
	c.Header("Content-Type", "application/zip")
	c.Status(http.StatusOK)

	zw := zip.NewWriter(c.Writer)
	for _, item := range targets {
		f, oErr := os.Open(item.cf.filePath)
		if oErr != nil {
			continue
		}
		w, cErr := zw.Create(item.cf.fileName)
		if cErr == nil {
			_, _ = io.CopyN(w, f, item.snapSize)
		}
		_ = f.Close()
	}
	_ = zw.Close()
	return nil, errNoop
}

func multiCaptureStream(c *gin.Context) (any, error) {
	session, err := getAuthorizedMultiCaptureSession(c)
	if err != nil {
		return nil, err
	}

	wsConn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return nil, newWsError("%v", err)
	}
	conn := websocketx.NewConn(wsConn)
	pingTransport := newWebsocketPingTransport(conn, func() error {
		return wsConn.Close()
	})
	stopPing := startWebsocketPingTicker(c.Request.Context(), 10*time.Second, pingTransport)
	deregisterPAT := registerPATConnection(c, func() { _ = pingTransport.Close() })
	defer deregisterPAT()
	defer stopPing()
	defer wsConn.Close()

	ch, unsubscribe := session.subscribe()
	defer unsubscribe()

	sendJSON := func(msg multiCaptureWSMessage) error {
		raw, mErr := json.Marshal(msg)
		if mErr != nil {
			return mErr
		}
		return conn.WriteMessage(websocket.TextMessage, raw)
	}

	initial := session.snapshotStatus()
	if err := sendJSON(multiCaptureWSMessage{Type: "status", Data: initial}); err != nil {
		return nil, newWsError("%v", err)
	}
	if !initial.Running {
		_ = sendJSON(multiCaptureWSMessage{Type: "stopped", Data: initial, Error: initial.Error})
		return nil, newWsError("")
	}

	clientDone := make(chan struct{})
	go func() {
		defer close(clientDone)
		for {
			if _, _, rerr := wsConn.ReadMessage(); rerr != nil {
				return
			}
		}
	}()

	for {
		select {
		case <-clientDone:
			return nil, newWsError("")
		case <-c.Request.Context().Done():
			return nil, newWsError("")
		case msg, ok := <-ch:
			if !ok {
				return nil, newWsError("")
			}
			if err := sendJSON(msg); err != nil {
				return nil, newWsError("%v", err)
			}
			if msg.Type == "stopped" {
				return nil, newWsError("")
			}
		}
	}
}
