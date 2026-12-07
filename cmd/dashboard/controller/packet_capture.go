package controller

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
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
	"github.com/nezhahq/nezha/service/singleton"
)

const (
	captureMaxStoredPackets      = 20000
	captureMaxActivePerUser      = 4
	captureStoppedRetention      = 15 * time.Minute
	captureAgentAttachTimeout    = 20 * time.Second
	captureBatchFlushInterval    = 180 * time.Millisecond
	captureMaxLiveBatchSummaries = 250
	captureMaxInitialSummaries   = 2000
)

type captureWSMessage struct {
	Type  string                      `json:"type"`
	Data  any                         `json:"data,omitempty"`
	Stats *packetcapture.CaptureStats `json:"stats,omitempty"`
	Error string                      `json:"error,omitempty"`
}

type captureLogItem struct {
	Time    string `json:"time"`
	Level   string `json:"level"`
	Message string `json:"message"`
}

type startCaptureResponse struct {
	SessionID  string `json:"sessionId"`
	ServerID   uint64 `json:"serverId"`
	ServerName string `json:"serverName"`
	Command    string `json:"command"`
}

type installTcpdumpRequest struct {
	PackageID string `json:"packageId"`
}

type captureSession struct {
	ID         string
	ServerID   uint64
	ServerName string
	UserID     uint64
	Config     packetcapture.CaptureConfig
	Command    string

	mu           sync.RWMutex
	pcapHeader   *packetcapture.GlobalHeader
	packets      []*packetcapture.RawPacket
	stats        packetcapture.CaptureStats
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
	subscribers map[chan captureWSMessage]struct{}

	manager *captureSessionManager
}

type captureSessionManager struct {
	mu       sync.RWMutex
	sessions map[string]*captureSession
}

var globalCaptureSessions = &captureSessionManager{
	sessions: make(map[string]*captureSession),
}

func (m *captureSessionManager) get(id string) *captureSession {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.sessions[id]
}

func (m *captureSessionManager) remove(id string) {
	m.mu.Lock()
	delete(m.sessions, id)
	m.mu.Unlock()
}

func (m *captureSessionManager) activeCountForUser(userID uint64) int {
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

func (m *captureSessionManager) add(s *captureSession) {
	m.mu.Lock()
	m.sessions[s.ID] = s
	m.mu.Unlock()
}

func (s *captureSession) isRunning() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.stats.Running && !s.stopFlag && !s.stopped
}

func (s *captureSession) isStopRequested() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.stopFlag || s.stopped
}

func (s *captureSession) waitDone() <-chan struct{} {
	s.doneInit.Do(func() {
		s.doneCh = make(chan struct{})
	})
	return s.doneCh
}

func (s *captureSession) markDone() {
	_ = s.waitDone()
	s.doneOnce.Do(func() {
		close(s.doneCh)
	})
}

func (s *captureSession) subscribe() (chan captureWSMessage, func()) {
	ch := make(chan captureWSMessage, 64)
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

func (s *captureSession) broadcast(msg captureWSMessage) {
	s.subMu.Lock()
	defer s.subMu.Unlock()
	for ch := range s.subscribers {
		select {
		case ch <- msg:
		default:
			// Drop non-critical frame for slow consumer rather than blocking capture pump.
		}
	}
}

func (s *captureSession) snapshotStats() packetcapture.CaptureStats {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st := s.stats
	st.SessionID = s.ID
	st.ServerID = s.ServerID
	st.Protocols = make(map[string]int, len(s.stats.Protocols))
	for k, v := range s.stats.Protocols {
		st.Protocols[k] = v
	}
	if !s.startTime.IsZero() && (st.Running || st.TotalPackets > 0) {
		elapsed := time.Since(s.startTime).Seconds()
		if elapsed < 0.1 {
			elapsed = 0.1
		}
		st.ElapsedSec = elapsed
		st.PacketsPerSec = float64(st.TotalPackets) / elapsed
		st.BytesPerSec = float64(st.TotalBytes) / elapsed
	}
	return st
}

func (s *captureSession) snapshotSummaries() []packetcapture.PacketSummary {
	s.mu.RLock()
	defer s.mu.RUnlock()
	pktSlice := s.packets
	if len(pktSlice) > captureMaxInitialSummaries {
		pktSlice = pktSlice[len(pktSlice)-captureMaxInitialSummaries:]
	}
	out := make([]packetcapture.PacketSummary, len(pktSlice))
	for i, p := range pktSlice {
		out[i] = p.Summary
	}
	return out
}

func (s *captureSession) clearPackets() {
	s.mu.Lock()
	s.packets = s.packets[:0]
	running := s.stats.Running
	cmd := s.stats.Command
	s.stats = packetcapture.CaptureStats{
		SessionID: s.ID,
		ServerID:  s.ServerID,
		Running:   running,
		Protocols: map[string]int{},
		Command:   cmd,
	}
	if running {
		s.startTime = time.Now()
	}
	s.mu.Unlock()
	s.broadcast(captureWSMessage{Type: "stats", Data: s.snapshotStats()})
}

func (s *captureSession) stop() {
	s.stopOnce.Do(func() {
		s.mu.Lock()
		s.stopFlag = true
		s.stats.Running = false
		agentIo := s.agentIo
		s.mu.Unlock()

		if agentIo != nil {
			// Send Ctrl-C (SIGINT) with TerminalGRPC 0x00 data prefix so tcpdump exits promptly,
			// then force-close the stream shortly after if the remote PTY has not closed yet.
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

func (s *captureSession) finish(err error) {
	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		s.markDone()
		return
	}
	s.stopped = true
	s.stopFlag = true
	s.stats.Running = false
	if err != nil {
		s.stopErr = err.Error()
	}
	agentIo := s.agentIo
	s.agentIo = nil
	if s.cleanupTimer != nil {
		s.cleanupTimer.Stop()
	}
	s.cleanupTimer = time.AfterFunc(captureStoppedRetention, func() {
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

	msg := captureWSMessage{
		Type: "stopped",
		Data: s.snapshotStats(),
	}
	if err != nil {
		msg.Error = err.Error()
	}
	s.broadcast(msg)
	s.markDone()
}

func (s *captureSession) runPump(agentIo io.ReadWriteCloser, ptyScript string) {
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

	// Write command to PTY with TerminalGRPC 0x00 stdin frame prefix.
	cmdBytes := append([]byte{0x00}, []byte(ptyScript)...)
	if _, err := agentIo.Write(cmdBytes); err != nil {
		s.finish(fmt.Errorf("failed to start remote tcpdump: %w", err))
		return
	}

	var batchMu sync.Mutex
	batch := make([]packetcapture.PacketSummary, 0, 64)
	stopFlusher := make(chan struct{})
	flusherDone := make(chan struct{})

	go func() {
		defer close(flusherDone)
		ticker := time.NewTicker(captureBatchFlushInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if s.isStopRequested() {
					return
				}
				batchMu.Lock()
				var toSend []packetcapture.PacketSummary
				if len(batch) > 0 {
					if len(batch) > captureMaxLiveBatchSummaries {
						toSend = append([]packetcapture.PacketSummary(nil), batch[len(batch)-captureMaxLiveBatchSummaries:]...)
					} else {
						toSend = batch
					}
					batch = make([]packetcapture.PacketSummary, 0, 64)
				}
				batchMu.Unlock()
				st := s.snapshotStats()
				if !st.Running {
					return
				}
				if len(toSend) > 0 {
					s.broadcast(captureWSMessage{Type: "packets", Data: toSend, Stats: &st})
				} else {
					s.broadcast(captureWSMessage{Type: "stats", Data: st})
				}
			case <-stopFlusher:
				batchMu.Lock()
				var toSend []packetcapture.PacketSummary
				if len(batch) > captureMaxLiveBatchSummaries {
					toSend = append([]packetcapture.PacketSummary(nil), batch[len(batch)-captureMaxLiveBatchSummaries:]...)
				} else {
					toSend = batch
				}
				batch = nil
				batchMu.Unlock()
				if len(toSend) > 0 {
					st := s.snapshotStats()
					s.broadcast(captureWSMessage{Type: "packets", Data: toSend, Stats: &st})
				}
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

	gbChannelID := strings.TrimSpace(s.Config.GBChannelID)
	sipMsgType := strings.TrimSpace(s.Config.SIPMsgType)
	hasAppFilter := gbChannelID != "" || sipMsgType != ""

	seq := 0
	for {
		if s.isStopRequested() {
			stopFlushOnce()
			s.finish(nil)
			return
		}
		seq++
		pkt, rerr := sr.ReadNext(seq)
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

		if hasAppFilter && !packetcapture.MatchesCaptureFilter(pkt, gbChannelID, sipMsgType) {
			continue
		}

		s.mu.Lock()
		s.stats.TotalPackets++
		pkt.No = s.stats.TotalPackets
		pkt.Summary.No = pkt.No
		if len(s.packets) < captureMaxStoredPackets {
			s.packets = append(s.packets, pkt)
		}
		s.stats.TotalBytes += int64(pkt.OrigLen)
		s.stats.Protocols[pkt.Summary.Protocol]++
		reachedMax := s.Config.MaxPackets > 0 && s.stats.TotalPackets >= s.Config.MaxPackets
		s.mu.Unlock()

		batchMu.Lock()
		batch = append(batch, pkt.Summary)
		batchMu.Unlock()

		if reachedMax {
			s.stop()
			stopFlushOnce()
			s.finish(nil)
			return
		}
	}
}

func captureLocalizedErr(msg string) error {
	if singleton.Localizer != nil {
		return singleton.Localizer.ErrorT(msg)
	}
	return errors.New(msg)
}

func requireCaptureServerAccess(c *gin.Context, serverID uint64) (*model.Server, error) {
	server, _ := singleton.ServerShared.Get(serverID)
	if server == nil || server.GetTaskStream() == nil {
		return nil, captureLocalizedErr("server not found or not connected")
	}
	if !server.HasPermission(c) {
		return nil, captureLocalizedErr("permission denied")
	}
	if err := requireAgentSupportsDeploy(server); err != nil {
		return nil, err
	}
	return server, nil
}

func execCaptureCommand(ctx context.Context, serverID uint64, script string, timeoutSec uint32) (*model.ExecResult, error) {
	script = strings.ReplaceAll(script, "\r\n", "\n")
	req := model.ExecRequest{
		Cmd:            "sh",
		Args:           []string{"-c", script},
		TimeoutSeconds: timeoutSec,
	}
	timeout := time.Duration(timeoutSec+5) * time.Second
	raw, err := rpc.CallAgentForDeploy(ctx, serverID, model.TaskTypeExec, req, timeout)
	if err != nil {
		return nil, err
	}
	var res model.ExecResult
	if err := json.Unmarshal(raw, &res); err != nil {
		return nil, err
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return &res, nil
}

func listCapturePackages(c *gin.Context) ([]packetcapture.OfflinePackage, error) {
	return packetcapture.ListBuiltinPackages(), nil
}

func detectCaptureEnv(c *gin.Context) (*packetcapture.ServerEnvInfo, error) {
	serverID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || serverID == 0 {
		return nil, errors.New("invalid server id")
	}
	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}
	res, err := execCaptureCommand(c.Request.Context(), server.ID, packetcapture.EnvDetectScript, 20)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect server environment: %w", err)
	}
	env := packetcapture.ParseEnvOutput(res.Stdout, server.ID, server.Name)
	return &env, nil
}

func installCaptureTcpdump(c *gin.Context) (*packetcapture.ServerEnvInfo, error) {
	serverID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || serverID == 0 {
		return nil, errors.New("invalid server id")
	}
	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}

	var req installTcpdumpRequest
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&req); err != nil {
			return nil, err
		}
	}

	releaseControl, controlErr := beginServerControl(c, server.ID)
	if controlErr != nil {
		return nil, controlErr
	}
	defer releaseControl()

	envRes, err := execCaptureCommand(c.Request.Context(), server.ID, packetcapture.EnvDetectScript, 20)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect server environment: %w", err)
	}
	env := packetcapture.ParseEnvOutput(envRes.Stdout, server.ID, server.Name)

	pkgID := strings.TrimSpace(req.PackageID)
	if pkgID == "" {
		pkgID = env.MatchedPackageID
	}
	if pkgID == "" {
		return nil, fmt.Errorf("no built-in static tcpdump package matches architecture %q", env.Arch)
	}

	binData, pkg, fullSHA, err := packetcapture.ReadBuiltinPackage(pkgID)
	if err != nil {
		return nil, err
	}

	remoteTmp := fmt.Sprintf("/tmp/nezha_tcpdump_%d", time.Now().UnixNano())
	stream, cleanup, err := openAgentFsTransferStream(c.Request.Context(), server.ID, &model.FsTransferRequest{
		Op:             model.MCPFsTransferOpUpload,
		Path:           remoteTmp,
		Size:           int64(len(binData)),
		ExpectedSHA256: fullSHA,
		Mode:           "0755",
		CreateDirs:     true,
	}, rpc.PurposeDeployTransfer, false)
	if err != nil {
		return nil, fmt.Errorf("failed to open upload stream: %w", err)
	}
	defer cleanup()

	ready, err := readXferFixedHeader(stream)
	if err != nil {
		return nil, fmt.Errorf("agent upload handshake failed: %w", err)
	}
	if ready.IsErr() {
		return nil, errors.New(ready.ErrMsg)
	}
	if !bytes.Equal(ready.Magic, model.MCPFsXferMagicUploadHdr) || ready.Size != int64(len(binData)) {
		return nil, errors.New("agent returned invalid upload ready frame")
	}

	if _, err := io.CopyN(stream, bytes.NewReader(binData), int64(len(binData))); err != nil {
		return nil, fmt.Errorf("failed to upload %s: %w", pkg.FileName, err)
	}

	final, err := readXferFixedHeader(stream)
	if err != nil {
		return nil, fmt.Errorf("agent did not acknowledge upload: %w", err)
	}
	if final.IsErr() {
		return nil, errors.New(final.ErrMsg)
	}
	if !bytes.Equal(final.Magic, model.MCPFsXferMagicOK) || hex.EncodeToString(final.SHA256) != fullSHA {
		return nil, errors.New("uploaded tcpdump binary verification failed")
	}

	installCmd := packetcapture.BuildInstallStaticBinaryCommand(remoteTmp, env.IsRoot, env.CanSudo)
	installRes, err := execCaptureCommand(c.Request.Context(), server.ID, installCmd, 30)
	if err != nil {
		return nil, fmt.Errorf("install command failed: %w", err)
	}
	if installRes.ExitCode != 0 {
		detail := strings.TrimSpace(installRes.Stderr)
		if detail == "" {
			detail = strings.TrimSpace(installRes.Stdout)
		}
		return nil, fmt.Errorf("install tcpdump failed (exit %d): %s", installRes.ExitCode, detail)
	}

	verifyRes, err := execCaptureCommand(c.Request.Context(), server.ID, packetcapture.EnvDetectScript, 20)
	if err != nil {
		return nil, fmt.Errorf("failed to verify tcpdump installation: %w", err)
	}
	newEnv := packetcapture.ParseEnvOutput(verifyRes.Stdout, server.ID, server.Name)
	if !newEnv.HasTcpdump {
		return &newEnv, errors.New("tcpdump was uploaded but still not detected in PATH")
	}
	return &newEnv, nil
}

func startCapture(c *gin.Context) (*startCaptureResponse, error) {
	var cfg packetcapture.CaptureConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		return nil, err
	}
	if cfg.ServerID == 0 {
		return nil, errors.New("serverId is required")
	}
	if err := packetcapture.ValidateCaptureConfig(cfg); err != nil {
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

	// Quick env check to verify tcpdump path and root/sudo status.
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

	baseCmd, displayCmd := packetcapture.BuildTcpdumpCommand(cfg, env)
	if strings.TrimSpace(cfg.GBChannelID) != "" || strings.TrimSpace(cfg.SIPMsgType) != "" {
		var appParts []string
		if v := strings.TrimSpace(cfg.GBChannelID); v != "" {
			appParts = append(appParts, "GBChannel="+v)
		}
		if v := strings.TrimSpace(cfg.SIPMsgType); v != "" {
			appParts = append(appParts, "SIP="+v)
		}
		displayCmd += "  [" + strings.Join(appParts, ", ") + "]"
	}

	errFile := fmt.Sprintf("/tmp/nzcap_%s.err", strings.ReplaceAll(streamID, "-", "")[:12])
	ptyScript := packetcapture.BuildPTYCaptureScript(baseCmd, errFile)

	session := &captureSession{
		ID:          streamID,
		ServerID:    server.ID,
		ServerName:  server.Name,
		UserID:      uid,
		Config:      cfg,
		Command:     displayCmd,
		packets:     make([]*packetcapture.RawPacket, 0, 256),
		startTime:   time.Now(),
		subscribers: make(map[chan captureWSMessage]struct{}),
		manager:     globalCaptureSessions,
		stats: packetcapture.CaptureStats{
			SessionID: streamID,
			ServerID:  server.ID,
			Running:   true,
			Protocols: map[string]int{},
			Command:   displayCmd,
		},
	}
	globalCaptureSessions.add(session)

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

	return &startCaptureResponse{
		SessionID:  streamID,
		ServerID:   server.ID,
		ServerName: server.Name,
		Command:    displayCmd,
	}, nil
}

func getAuthorizedCaptureSession(c *gin.Context) (*captureSession, error) {
	sessionID := c.Param("id")
	session := globalCaptureSessions.get(sessionID)
	if session == nil {
		return nil, errors.New("capture session not found")
	}
	if !callerIsAdmin(c) && session.UserID != getUid(c) {
		return nil, captureLocalizedErr("permission denied")
	}
	return session, nil
}

func stopCaptureSession(c *gin.Context) (any, error) {
	session, err := getAuthorizedCaptureSession(c)
	if err != nil {
		return nil, err
	}
	session.stop()
	select {
	case <-session.waitDone():
	case <-time.After(250 * time.Millisecond):
	}
	st := session.snapshotStats()
	st.Running = false
	return st, nil
}

func clearCaptureSession(c *gin.Context) (any, error) {
	session, err := getAuthorizedCaptureSession(c)
	if err != nil {
		return nil, err
	}
	session.clearPackets()
	return nil, nil
}

func getCapturePacketDetail(c *gin.Context) (*packetcapture.PacketDetail, error) {
	session, err := getAuthorizedCaptureSession(c)
	if err != nil {
		return nil, err
	}
	no, err := strconv.Atoi(c.Param("no"))
	if err != nil || no <= 0 {
		return nil, errors.New("invalid packet number")
	}
	session.mu.RLock()
	defer session.mu.RUnlock()
	var target *packetcapture.RawPacket
	if no <= len(session.packets) && session.packets[no-1].No == no {
		target = session.packets[no-1]
	} else {
		for _, p := range session.packets {
			if p.No == no {
				target = p
				break
			}
		}
	}
	if target == nil {
		return nil, fmt.Errorf("packet #%d not found", no)
	}
	detail := packetcapture.DissectPacket(target, true)
	return &detail, nil
}

func exportCapturePcap(c *gin.Context) (any, error) {
	session, err := getAuthorizedCaptureSession(c)
	if err != nil {
		return nil, err
	}
	session.mu.RLock()
	if session.pcapHeader == nil || len(session.packets) == 0 {
		session.mu.RUnlock()
		return nil, errors.New("no captured packets available to export")
	}
	var buf bytes.Buffer
	buf.Write(session.pcapHeader.Raw[:])
	for _, p := range session.packets {
		buf.Write(p.HeaderRaw[:])
		buf.Write(p.Data)
	}
	serverID := session.ServerID
	session.mu.RUnlock()

	filename := fmt.Sprintf("capture_server%d_%s.pcap", serverID, time.Now().Format("20060102_150405"))
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	c.Header("Content-Type", "application/vnd.tcpdump.pcap")
	c.Data(http.StatusOK, "application/vnd.tcpdump.pcap", buf.Bytes())
	return nil, errNoop
}

func captureStream(c *gin.Context) (any, error) {
	session, err := getAuthorizedCaptureSession(c)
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

	sendJSON := func(msg captureWSMessage) error {
		raw, mErr := json.Marshal(msg)
		if mErr != nil {
			return mErr
		}
		return conn.WriteMessage(websocket.TextMessage, raw)
	}

	// Send initial snapshot so reconnecting clients see existing packets/stats immediately.
	if existing := session.snapshotSummaries(); len(existing) > 0 {
		if err := sendJSON(captureWSMessage{Type: "packets", Data: existing}); err != nil {
			return nil, newWsError("%v", err)
		}
	}
	if err := sendJSON(captureWSMessage{Type: "stats", Data: session.snapshotStats()}); err != nil {
		return nil, newWsError("%v", err)
	}
	session.mu.RLock()
	alreadyStopped := session.stopped
	stopErr := session.stopErr
	session.mu.RUnlock()
	if alreadyStopped {
		_ = sendJSON(captureWSMessage{Type: "stopped", Data: session.snapshotStats(), Error: stopErr})
		return nil, newWsError("")
	}

	// Read loop detects client disconnect.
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
