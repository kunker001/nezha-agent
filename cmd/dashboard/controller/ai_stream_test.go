package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func aiStreamCtx(t *testing.T, uid uint64, body any) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	raw, err := json.Marshal(body)
	require.NoError(t, err)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/v1/ai/chat/stream", bytes.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: uid}, Role: model.RoleMember})
	return c, w
}

func TestAIChatStreamEmitsOrderedLifecycleEvents(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	requestCount := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestCount++
		if requestCount == 1 {
			_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
				Role: "assistant",
				ToolCalls: []openAIToolCall{{
					ID: "call-stream", Type: "function",
					Function: openAIToolCallFunc{Name: "server.list", Arguments: `{}`},
				}},
			}}}})
			return
		}
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "stream done"}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	c, recorder := aiStreamCtx(t, 100, map[string]any{
		"model_id": modelID, "message": "list", "permission_mode": "auto",
	})

	aiChatStream(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	require.Contains(t, recorder.Header().Get("Content-Type"), "text/event-stream")
	body := recorder.Body.String()
	events := []string{
		"event: stream.open",
		"event: conversation.started",
		"event: provider.started",
		"event: provider.completed",
		"event: tool.started",
		"event: tool.completed",
		"event: assistant.completed",
		"event: done",
	}
	last := -1
	for _, event := range events {
		index := strings.Index(body, event)
		require.Greater(t, index, last, "event %s must appear in order; body=%s", event, body)
		last = index
	}
	require.Contains(t, body, "stream done")
}

func TestBoundedAIStreamError(t *testing.T) {
	message := boundedAIStreamError(errors.New(strings.Repeat("界", 1000)))
	require.LessOrEqual(t, len(message), 2051)
	require.True(t, strings.HasSuffix(message, "..."))
	require.True(t, strings.ToValidUTF8(message, "") == message)
}

func TestAIChatStreamEmitsApprovalRequired(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant",
			ToolCalls: []openAIToolCall{{
				ID: "call-stream-approval", Type: "function",
				Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo"}`},
			}},
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	c, recorder := aiStreamCtx(t, 100, map[string]any{"model_id": modelID, "message": "echo"})

	aiChatStream(c)

	body := recorder.Body.String()
	require.Contains(t, body, "event: approval.required")
	require.Contains(t, body, `"approval_id":`)
	require.Contains(t, body, "event: done")
}

func TestAIConversationOperationCanBeInspectedAndCancelledByOwner(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	providerStarted := make(chan struct{})
	providerRelease := make(chan struct{})
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(providerStarted)
		<-providerRelease
	}))
	defer ts.Close()
	defer close(providerRelease)
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	chatCtx := aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "wait"})
	type chatResult struct {
		response *aiChatResponse
		err      error
	}
	chatDone := make(chan chatResult, 1)
	go func() {
		response, err := aiChat(chatCtx)
		chatDone <- chatResult{response: response, err: err}
	}()
	select {
	case <-providerStarted:
	case <-time.After(3 * time.Second):
		t.Fatal("provider request did not start")
	}

	var conv model.AIConversation
	require.NoError(t, singleton.DB.Where("user_id = ?", 100).First(&conv).Error)
	statusCtx := aiChatCtx(t, 100, nil)
	statusCtx.Request = httptest.NewRequest(http.MethodGet, "/api/v1/ai/conversations/1/operation", nil)
	statusCtx.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(conv.ID, 10)}}
	status, err := getAIConversationOperation(statusCtx)
	require.NoError(t, err)
	require.True(t, status.Active)
	require.True(t, status.Cancellable)

	foreignCancel := aiChatCtx(t, 200, nil)
	foreignCancel.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(conv.ID, 10)}}
	_, err = cancelAIConversationOperation(foreignCancel)
	require.Error(t, err)
	require.Contains(t, err.Error(), "permission denied")

	cancelCtx := aiChatCtx(t, 100, nil)
	cancelCtx.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(conv.ID, 10)}}
	cancelResult, err := cancelAIConversationOperation(cancelCtx)
	require.NoError(t, err)
	require.True(t, cancelResult.Cancelled)
	select {
	case result := <-chatDone:
		require.Error(t, result.err)
		require.ErrorIs(t, result.err, context.Canceled)
	case <-time.After(3 * time.Second):
		t.Fatal("chat request was not cancelled")
	}

	status, err = getAIConversationOperation(statusCtx)
	require.NoError(t, err)
	require.False(t, status.Active)
	require.False(t, status.Cancellable)
}
