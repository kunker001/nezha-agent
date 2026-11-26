package controller

import (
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
