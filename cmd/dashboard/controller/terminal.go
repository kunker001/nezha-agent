package controller

import (
	"errors"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/websocketx"
	"github.com/nezhahq/nezha/service/rpc"
	"github.com/nezhahq/nezha/service/singleton"
)

// Allow the frontend's 512 KiB clipboard payload plus xterm's bracketed-paste
// control bytes, while keeping the complete tagged message below the 1 MiB
// IO stream relay buffer.
const terminalWebSocketInputLimit int64 = 512*1024 + 64

// Create web ssh terminal
// @Summary Create web ssh terminal
// @Description Create web ssh terminal
// @Tags auth required
// @Accept json
// @Param terminal body model.TerminalForm true "TerminalForm"
// @Produce json
// @Success 200 {object} model.CreateTerminalResponse
// @Router /terminal [post]
func createTerminal(c *gin.Context) (*model.CreateTerminalResponse, error) {
	prepareAgentcompatCapabilityHeader(c)
	var createTerminalReq model.TerminalForm
	if err := c.ShouldBind(&createTerminalReq); err != nil {
		return nil, err
	}

	server, _ := singleton.ServerShared.Get(createTerminalReq.ServerID)
	if server == nil {
		return nil, singleton.Localizer.ErrorT("server not found or not connected")
	}
	if server.GetTaskStream() == nil {
		return nil, singleton.Localizer.ErrorT("server not found or not connected")
	}

	if !server.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	uid := getUid(c)
	isAdmin := callerIsAdmin(c)

	// If explicit session requested, check existence and permission
	if createTerminalReq.SessionID != "" {
		session := globalTerminalSessions.Get(createTerminalReq.SessionID)
		if session != nil && !session.closed && (isAdmin || session.UserID == uid) {
			return &model.CreateTerminalResponse{
				SessionID:  session.ID,
				ServerID:   server.ID,
				ServerName: server.Name,
			}, nil
		}
	}

	// If not forcing a new session, resume any idle/unclosed session for this server
	if !createTerminalReq.ForceNew {
		if idle := globalTerminalSessions.FindIdleSession(server.ID, uid, isAdmin); idle != nil {
			return &model.CreateTerminalResponse{
				SessionID:  idle.ID,
				ServerID:   server.ID,
				ServerName: server.Name,
			}, nil
		}
	}

	releaseControl, controlErr := beginServerControl(c, server.ID)
	if controlErr != nil {
		return nil, controlErr
	}
	defer releaseControl()

	session, err := globalTerminalSessions.CreateSession(server, uid)
	if err != nil {
		return nil, err
	}

	return &model.CreateTerminalResponse{
		SessionID:  session.ID,
		ServerID:   server.ID,
		ServerName: server.Name,
	}, nil
}

// TerminalStream web ssh terminal stream
// @Summary Terminal stream
// @Description Terminal stream
// @Tags auth required
// @Param id path string true "Stream UUID"
// @Success 200 {object} model.CommonResponse[any]
// @Router /ws/terminal/{id} [get]
func terminalStream(c *gin.Context) (any, error) {
	streamId := c.Param("id")
	// GHSA-style fix: io_stream sessions must be reachable only by their creator
	// (or an admin). Without this, any authenticated user who learns a stream
	// UUID — via Referer leak, access logs, browser history — can hijack a live
	// terminal and gain shell access to the target server.
	if !streamAttachAllowedForRequest(c, streamId) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	session := globalTerminalSessions.Get(streamId)
	if session == nil {
		if _, err := rpc.NezhaHandlerSingleton.GetStream(streamId); err != nil {
			return nil, err
		}
	}

	wsConn, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return nil, newWsError("%v", err)
	}
	wsConn.SetReadLimit(terminalWebSocketInputLimit)
	conn := websocketx.NewConn(wsConn)
	// Ending the session must detach the stream too: closing only the
	// WebSocket does not end a relay that is blocked writing to an agent
	// that stopped reading, and the deferred CloseStream waits for that relay.
	pingTransport := newWebsocketPingTransport(conn, func() error {
		return errors.Join(wsConn.Close(), rpc.NezhaHandlerSingleton.CloseStream(streamId))
	})
	stopPing := startWebsocketPingTicker(c.Request.Context(), time.Second*10, pingTransport)

	deregisterPAT := registerPATConnection(c, func() { _ = pingTransport.Close() })
	defer deregisterPAT()
	// Join the ping worker before PAT and WebSocket cleanup can close its writer.
	defer stopPing()

	if session != nil {
		history := session.AttachUser(conn)
		defer session.DetachUser(conn)

		if len(history) > 0 {
			if _, err := conn.Write(history); err != nil {
				return nil, newWsError("%v", err)
			}
		}

		buf := make([]byte, 32768)
		for {
			n, err := conn.Read(buf)
			if err != nil {
				break
			}
			if n > 0 {
				if err := session.ForwardUserInput(c.Request.Context(), buf[:n]); err != nil {
					break
				}
			}
		}
		return nil, newWsError("")
	}

	// Fallback for legacy streams
	defer rpc.NezhaHandlerSingleton.CloseStream(streamId)

	if err = rpc.NezhaHandlerSingleton.UserConnected(streamId, conn); err != nil {
		return nil, newWsError("%v", err)
	}

	if err = rpc.NezhaHandlerSingleton.StartStream(streamId, time.Second*10); err != nil {
		return nil, newWsError("%v", err)
	}

	return nil, newWsError("")
}

// List online terminal sessions
// @Summary List online terminal sessions
// @Description List online terminal sessions
// @Tags auth required
// @Produce json
// @Success 200 {object} model.CommonResponse[[]model.TerminalSessionInfo]
// @Router /terminal/sessions [get]
func listTerminalSessions(c *gin.Context) ([]model.TerminalSessionInfo, error) {
	return globalTerminalSessions.List(getUid(c), callerIsAdmin(c)), nil
}

// Delete terminal session
// @Summary Delete terminal session
// @Description Delete terminal session
// @Tags auth required
// @Param id path string true "Session ID"
// @Produce json
// @Success 200 {object} model.CommonResponse[any]
// @Router /terminal/session/{id} [delete]
func deleteTerminalSession(c *gin.Context) (any, error) {
	streamId := c.Param("id")
	session := globalTerminalSessions.Get(streamId)
	if session == nil {
		return nil, singleton.Localizer.ErrorT("session not found")
	}

	if !callerIsAdmin(c) && session.UserID != getUid(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	session.Close()
	return nil, nil
}
