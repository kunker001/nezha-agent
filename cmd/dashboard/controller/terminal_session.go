package controller

import (
	"context"
	"io"
	"sync"
	"time"

	"github.com/goccy/go-json"
	"github.com/hashicorp/go-uuid"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/websocketx"
	"github.com/nezhahq/nezha/proto"
	"github.com/nezhahq/nezha/service/rpc"
)

const (
	terminalBufferSize  = 128 * 1024 // 128 KB ring buffer for terminal history
	terminalIdleTimeout = 5 * time.Minute
	agentWaitTimeout    = 15 * time.Second
)

type terminalRollingBuffer struct {
	buf []byte
	mu  sync.Mutex
}

func newTerminalRollingBuffer(maxSize int) *terminalRollingBuffer {
	return &terminalRollingBuffer{
		buf: make([]byte, 0, maxSize),
	}
}

func (rb *terminalRollingBuffer) Write(p []byte) {
	rb.mu.Lock()
	defer rb.mu.Unlock()
	rb.buf = append(rb.buf, p...)
	if len(rb.buf) > terminalBufferSize {
		excess := len(rb.buf) - terminalBufferSize
		rb.buf = rb.buf[excess:]
	}
}

func (rb *terminalRollingBuffer) Bytes() []byte {
	rb.mu.Lock()
	defer rb.mu.Unlock()
	if len(rb.buf) == 0 {
		return nil
	}
	res := make([]byte, len(rb.buf))
	copy(res, rb.buf)
	return res
}

// TerminalSession represents an active or holding server terminal session.
type TerminalSession struct {
	ID          string
	ServerID    uint64
	ServerName  string
	UserID      uint64
	CreatedAt   time.Time
	LastActive  time.Time
	IsConnected bool

	mu             sync.Mutex
	agentIo        io.ReadWriteCloser
	agentReady     chan struct{}
	agentReadyOnce sync.Once
	userConn       *websocketx.Conn
	buffer         *terminalRollingBuffer
	idleTimer      *time.Timer
	closed         bool
	manager        *terminalSessionManager
}

func (s *TerminalSession) markAgentReady() {
	s.agentReadyOnce.Do(func() {
		if s.agentReady != nil {
			close(s.agentReady)
		}
	})
}

type terminalSessionManager struct {
	sessions map[string]*TerminalSession
	mu       sync.RWMutex
}

var globalTerminalSessions = &terminalSessionManager{
	sessions: make(map[string]*TerminalSession),
}

func (m *terminalSessionManager) Get(id string) *TerminalSession {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.sessions[id]
}

func (m *terminalSessionManager) Remove(id string) {
	m.mu.Lock()
	delete(m.sessions, id)
	m.mu.Unlock()
}

func (m *terminalSessionManager) List(userID uint64, isAdmin bool) []model.TerminalSessionInfo {
	m.mu.RLock()
	defer m.mu.RUnlock()

	now := time.Now()
	res := make([]model.TerminalSessionInfo, 0, len(m.sessions))
	for _, s := range m.sessions {
		s.mu.Lock()
		if s.closed {
			s.mu.Unlock()
			continue
		}
		if !isAdmin && s.UserID != userID {
			s.mu.Unlock()
			continue
		}

		idleSec := int64(0)
		if !s.IsConnected {
			idleSec = int64(now.Sub(s.LastActive).Seconds())
			if idleSec < 0 {
				idleSec = 0
			}
		}

		info := model.TerminalSessionInfo{
			ID:          s.ID,
			ServerID:    s.ServerID,
			ServerName:  s.ServerName,
			UserID:      s.UserID,
			CreatedAt:   s.CreatedAt.Unix(),
			LastActive:  s.LastActive.Unix(),
			IsConnected: s.IsConnected,
			IdleSeconds: idleSec,
		}
		s.mu.Unlock()
		res = append(res, info)
	}
	return res
}

func (m *terminalSessionManager) FindIdleSession(serverID uint64, userID uint64, isAdmin bool) *TerminalSession {
	m.mu.RLock()
	defer m.mu.RUnlock()

	for _, s := range m.sessions {
		s.mu.Lock()
		match := s.ServerID == serverID && !s.closed && !s.IsConnected && (isAdmin || s.UserID == userID)
		s.mu.Unlock()
		if match {
			return s
		}
	}
	return nil
}

func (m *terminalSessionManager) CreateSession(server *model.Server, userID uint64) (*TerminalSession, error) {
	streamId, err := uuid.GenerateUUID()
	if err != nil {
		return nil, err
	}

	if err := rpc.NezhaHandlerSingleton.CreateStream(streamId, userID, server.ID); err != nil {
		return nil, err
	}

	session := &TerminalSession{
		ID:         streamId,
		ServerID:   server.ID,
		ServerName: server.Name,
		UserID:     userID,
		CreatedAt:  time.Now(),
		LastActive: time.Now(),
		agentReady: make(chan struct{}),
		buffer:     newTerminalRollingBuffer(terminalBufferSize),
		manager:    m,
	}

	// 5-minute initial timer in case user never connects to the stream
	session.idleTimer = time.AfterFunc(terminalIdleTimeout, func() {
		session.Close()
	})

	m.mu.Lock()
	m.sessions[streamId] = session
	m.mu.Unlock()

	// Notify agent
	terminalData, _ := json.Marshal(&model.TerminalTask{
		StreamID: streamId,
	})
	if err := server.SendTask(&proto.Task{
		Type: model.TaskTypeTerminalGRPC,
		Data: string(terminalData),
	}); err != nil {
		session.Close()
		return nil, err
	}

	// Wait for agent connection in background
	go func() {
		agentIo, ok := rpc.NezhaHandlerSingleton.WaitForAgent(context.Background(), streamId, agentWaitTimeout)
		if !ok || agentIo == nil {
			session.Close()
			return
		}
		session.startAgentPump(agentIo)
	}()

	return session, nil
}

func (s *TerminalSession) startAgentPump(agentIo io.ReadWriteCloser) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		_ = agentIo.Close()
		return
	}
	s.agentIo = agentIo
	s.LastActive = time.Now()
	s.mu.Unlock()
	s.markAgentReady()

	buf := make([]byte, 32768)
	for {
		n, err := agentIo.Read(buf)
		if n > 0 {
			s.mu.Lock()
			s.LastActive = time.Now()
			s.buffer.Write(buf[:n])
			userConn := s.userConn
			s.mu.Unlock()

			if userConn != nil {
				_, _ = userConn.Write(buf[:n])
			}
		}
		if err != nil {
			// Agent process terminated (e.g. user exited shell)
			s.Close()
			break
		}
	}
}

func (s *TerminalSession) AttachUser(conn *websocketx.Conn) []byte {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.closed {
		return nil
	}

	if s.idleTimer != nil {
		s.idleTimer.Stop()
		s.idleTimer = nil
	}

	if s.userConn != nil && s.userConn != conn {
		_ = s.userConn.Close()
	}

	s.userConn = conn
	s.IsConnected = true
	s.LastActive = time.Now()

	return s.buffer.Bytes()
}

func (s *TerminalSession) DetachUser(conn *websocketx.Conn) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.userConn == conn {
		s.userConn = nil
		s.IsConnected = false
		s.LastActive = time.Now()

		if !s.closed {
			if s.idleTimer != nil {
				s.idleTimer.Stop()
			}
			s.idleTimer = time.AfterFunc(terminalIdleTimeout, func() {
				s.Close()
			})
		}
	}
}

func (s *TerminalSession) ForwardUserInput(ctx context.Context, data []byte) error {
	s.mu.Lock()
	s.LastActive = time.Now()
	agentIo := s.agentIo
	closed := s.closed
	readyCh := s.agentReady
	s.mu.Unlock()

	if closed {
		return io.EOF
	}
	if agentIo == nil && readyCh != nil {
		select {
		case <-readyCh:
		case <-ctx.Done():
			return ctx.Err()
		}
		s.mu.Lock()
		agentIo = s.agentIo
		closed = s.closed
		s.mu.Unlock()
	}

	if closed || agentIo == nil {
		return io.EOF
	}

	_, err := agentIo.Write(data)
	return err
}

func (s *TerminalSession) Close() {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true

	if s.idleTimer != nil {
		s.idleTimer.Stop()
		s.idleTimer = nil
	}

	agentIo := s.agentIo
	userConn := s.userConn
	s.agentIo = nil
	s.userConn = nil
	s.IsConnected = false
	s.mu.Unlock()
	s.markAgentReady()

	if agentIo != nil {
		_ = agentIo.Close()
	}
	if userConn != nil {
		_ = userConn.Close()
	}

	if s.manager != nil {
		s.manager.Remove(s.ID)
	} else {
		globalTerminalSessions.Remove(s.ID)
	}
	if rpc.NezhaHandlerSingleton != nil {
		_ = rpc.NezhaHandlerSingleton.CloseStream(s.ID)
	}
}
