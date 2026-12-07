package controller

import (
	"bytes"
	"context"
	"io"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTerminalRollingBuffer(t *testing.T) {
	rb := newTerminalRollingBuffer(64)
	rb.Write([]byte("hello world"))
	assert.Equal(t, []byte("hello world"), rb.Bytes())

	// Write more than capacity
	large := make([]byte, terminalBufferSize+100)
	for i := range large {
		large[i] = byte('A' + (i % 26))
	}
	rb.Write(large)
	assert.Equal(t, terminalBufferSize, len(rb.Bytes()))
	assert.Equal(t, large[100:], rb.Bytes())
}

func TestTerminalSessionManagerLifecycle(t *testing.T) {
	mgr := &terminalSessionManager{
		sessions: make(map[string]*TerminalSession),
	}

	session1 := &TerminalSession{
		ID:         "stream-1",
		ServerID:   10,
		ServerName: "server-10",
		UserID:     1,
		CreatedAt:  time.Now(),
		LastActive: time.Now(),
		buffer:     newTerminalRollingBuffer(terminalBufferSize),
		manager:    mgr,
	}

	mgr.sessions[session1.ID] = session1

	// List sessions for user 1
	list := mgr.List(1, false)
	require.Len(t, list, 1)
	assert.Equal(t, "stream-1", list[0].ID)
	assert.Equal(t, uint64(10), list[0].ServerID)
	assert.Equal(t, "server-10", list[0].ServerName)

	// Foreign user 2 sees empty list
	listForeign := mgr.List(2, false)
	assert.Empty(t, listForeign)

	// Admin sees list
	listAdmin := mgr.List(2, true)
	require.Len(t, listAdmin, 1)

	// Find idle session
	idle := mgr.FindIdleSession(10, 1, false)
	require.NotNil(t, idle)
	assert.Equal(t, "stream-1", idle.ID)

	// When connected, idle session is not found
	session1.IsConnected = true
	idleConnected := mgr.FindIdleSession(10, 1, false)
	assert.Nil(t, idleConnected)

	// Close session
	session1.Close()
	assert.True(t, session1.closed)
	assert.Nil(t, mgr.Get("stream-1"))
}

type mockAgentIO struct {
	pr *io.PipeReader
	pw *io.PipeWriter
	written bytes.Buffer
}

func (m *mockAgentIO) Read(p []byte) (int, error)  { return m.pr.Read(p) }
func (m *mockAgentIO) Write(p []byte) (int, error) { return m.written.Write(p) }
func (m *mockAgentIO) Close() error                { _ = m.pw.Close(); return m.pr.Close() }

func TestTerminalSessionForwardUserInputWaitsForAgent(t *testing.T) {
	mgr := &terminalSessionManager{sessions: make(map[string]*TerminalSession)}
	session := &TerminalSession{
		ID:         "stream-wait",
		ServerID:   10,
		ServerName: "server-10",
		UserID:     1,
		CreatedAt:  time.Now(),
		LastActive: time.Now(),
		agentReady: make(chan struct{}),
		buffer:     newTerminalRollingBuffer(terminalBufferSize),
		manager:    mgr,
	}
	mgr.sessions[session.ID] = session

	pr, pw := io.Pipe()
	agent := &mockAgentIO{pr: pr, pw: pw}
	defer session.Close()

	errCh := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		errCh <- session.ForwardUserInput(ctx, []byte("ls\n"))
	}()

	time.Sleep(30 * time.Millisecond)
	go session.startAgentPump(agent)

	require.NoError(t, <-errCh)
	assert.Equal(t, "ls\n", agent.written.String())
}
