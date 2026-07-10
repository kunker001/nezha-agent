package controller

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const aiSSEHeartbeatInterval = 15 * time.Second

func aiChatStream(c *gin.Context) {
	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "streaming is not supported by this response writer"})
		return
	}
	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()
	c.Request = c.Request.WithContext(ctx)
	c.Header("Content-Type", "text/event-stream; charset=utf-8")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	var writeMu sync.Mutex
	writeEvent := func(event string, data any) {
		raw, err := json.Marshal(data)
		if err != nil {
			cancel()
			return
		}
		writeMu.Lock()
		defer writeMu.Unlock()
		if _, err := fmt.Fprintf(c.Writer, "event: %s\ndata: %s\n\n", event, raw); err != nil {
			cancel()
			return
		}
		flusher.Flush()
	}
	writeHeartbeat := func() {
		writeMu.Lock()
		defer writeMu.Unlock()
		if _, err := fmt.Fprint(c.Writer, ": ping\n\n"); err != nil {
			cancel()
			return
		}
		flusher.Flush()
	}

	writeEvent("stream.open", map[string]any{"timestamp": time.Now().UTC()})
	heartbeatDone := make(chan struct{})
	heartbeatStopped := make(chan struct{})
	defer func() {
		close(heartbeatDone)
		<-heartbeatStopped
	}()
	go func() {
		defer close(heartbeatStopped)
		ticker := time.NewTicker(aiSSEHeartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				writeHeartbeat()
			case <-heartbeatDone:
				return
			case <-ctx.Done():
				return
			}
		}
	}()

	result, err := aiChatWithEvents(c, writeEvent)
	if err != nil {
		writeEvent("error", map[string]any{"message": boundedAIStreamError(err)})
		return
	}
	writeEvent("done", result)
}

func boundedAIStreamError(err error) string {
	if err == nil {
		return ""
	}
	const maxBytes = 2048
	message := err.Error()
	if len(message) <= maxBytes {
		return message
	}
	return strings.ToValidUTF8(message[:maxBytes], "") + "..."
}
