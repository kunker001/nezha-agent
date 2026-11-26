package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/model"
	pb "github.com/nezhahq/nezha/proto"
	"github.com/nezhahq/nezha/service/rpc"
	"github.com/nezhahq/nezha/service/singleton"
)

type aiExecReplyStream struct {
	pb.NezhaService_RequestTaskServer
}

func (s *aiExecReplyStream) Context() context.Context {
	return context.Background()
}

func (s *aiExecReplyStream) Send(task *pb.Task) error {
	payload, _ := json.Marshal(model.ExecResult{ExitCode: 0, Stdout: "disk-ok\n"})
	rpc.DeliverMCPResultForTest(&pb.TaskResult{
		Id:         task.GetId(),
		Type:       task.GetType(),
		Successful: true,
		Data:       string(payload),
	})
	return nil
}

func setupAIChatTest(t *testing.T) func() {
	t.Helper()
	originalDB := singleton.DB
	originalConf := singleton.Conf
	originalServer := singleton.ServerShared
	aiOperations.Lock()
	originalOperations := aiOperations.byConversation
	aiOperations.byConversation = make(map[uint64]aiActiveOperation)
	aiOperations.Unlock()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	require.NoError(t, db.AutoMigrate(&model.AIModel{}, &model.AIConversation{}, &model.AIMessage{}, &model.AIToolApproval{}))
	singleton.DB = db
	singleton.Conf = &singleton.ConfigClass{Config: &model.Config{JWTSecretKey: "jwt-secret"}}
	singleton.Conf.SetAIOpsEnabled(true)
	sc := singleton.NewEmptyServerClassForTest()
	srv := &model.Server{Name: "alpha", Host: &model.Host{Version: MCPMinAgentVersion}}
	srv.ID = 7
	srv.SetUserID(100)
	sc.InsertForTest(srv)
	singleton.ServerShared = sc
	return func() {
		singleton.DB = originalDB
		singleton.Conf = originalConf
		singleton.ServerShared = originalServer
		aiOperations.Lock()
		aiOperations.byConversation = originalOperations
		aiOperations.Unlock()
	}
}

func aiChatCtx(t *testing.T, uid uint64, body any) *gin.Context {
	t.Helper()
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	raw, _ := json.Marshal(body)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/v1/ai/chat", bytes.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: uid}, Role: model.RoleMember})
	return c
}

func createEncryptedAIModelForTest(t *testing.T, baseURL string, enabled bool) uint64 {
	t.Helper()
	ciphertext, err := encryptAIAPIKey(singleton.Conf.JWTSecretKey, "sk-test")
	require.NoError(t, err)
	row := model.AIModel{
		Common:           model.Common{UserID: 100},
		Name:             "Test",
		Provider:         model.AIProviderCustom,
		BaseURL:          baseURL,
		Model:            "test-model",
		APIKeyCiphertext: ciphertext,
		APIKeyHint:       "sk-...test",
		Enabled:          enabled,
	}
	require.NoError(t, singleton.DB.Create(&row).Error)
	return row.ID
}

func TestAIChatRejectsPATCaller(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	c := aiChatCtx(t, 100, map[string]any{"model_id": 1, "message": "hi"})
	c.Set(apiTokenCtxKey, &model.APIToken{ID: 1})

	_, err := aiChat(c)
	require.Error(t, err)
	require.Contains(t, err.Error(), "not accessible by api token")
}

func TestListAIConversationsFiltersCurrentUserAndModel(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	require.NoError(t, singleton.DB.Create(&model.AIConversation{
		Common:  model.Common{UserID: 100},
		ModelID: 1,
		Title:   "mine",
	}).Error)
	require.NoError(t, singleton.DB.Create(&model.AIConversation{
		Common:  model.Common{UserID: 200},
		ModelID: 1,
		Title:   "foreign",
	}).Error)
	require.NoError(t, singleton.DB.Create(&model.AIConversation{
		Common:  model.Common{UserID: 100},
		ModelID: 2,
		Title:   "other model",
	}).Error)

	c := aiChatCtx(t, 100, nil)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/ai/conversations?model_id=1", nil)
	res, err := listAIConversations(c)
	require.NoError(t, err)
	require.Len(t, res, 1)
	require.Equal(t, "mine", res[0].Title)
}

func TestListAIConversationMessagesRejectsForeignConversation(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	foreign := model.AIConversation{Common: model.Common{UserID: 200}, ModelID: 1, Title: "foreign"}
	require.NoError(t, singleton.DB.Create(&foreign).Error)

	c := aiChatCtx(t, 100, nil)
	c.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(foreign.ID, 10)}}
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/ai/conversations/1/messages", nil)
	_, err := listAIConversationMessages(c)
	require.Error(t, err)
	require.Contains(t, err.Error(), "permission denied")
}

func TestAIExecRejectsPATCaller(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	c := aiChatCtx(t, 100, map[string]any{"server_id": 7, "cmd": "echo"})
	c.Set(apiTokenCtxKey, &model.APIToken{ID: 1})
	_, err := aiExec(c)
	require.Error(t, err)
	require.Contains(t, err.Error(), "not accessible by api token")
}

func TestAIExecBlocksDangerousCommandBeforeRPC(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	c := aiChatCtx(t, 100, map[string]any{"server_id": 7, "cmd": "rm", "args": []string{"-rf", "/"}})
	_, err := aiExec(c)
	require.Error(t, err)
	require.Contains(t, err.Error(), "AI safety policy")
}

func TestAIExecWorksWhenExternalMCPIsDisabled(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	rpc.SetMCPKillSwitchObserver(func() bool {
		return singleton.Conf == nil || !singleton.Conf.MCPEnabled()
	})
	t.Cleanup(func() { rpc.SetMCPKillSwitchObserver(nil) })

	srv, ok := singleton.ServerShared.Get(7)
	require.True(t, ok)
	srv.SetTaskStream(&aiExecReplyStream{})
	singleton.Conf.SetMCPEnabled(false)

	result, err := aiExec(aiChatCtx(t, 100, map[string]any{
		"server_id": 7,
		"cmd":       "df",
		"args":      []string{"-h"},
	}))

	require.NoError(t, err)
	require.Equal(t, "disk-ok\n", result.Stdout)
}

func TestAIChatRejectsDisabledModel(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	modelID := createEncryptedAIModelForTest(t, "http://example.test", false)

	_, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "hi"}))

	require.Error(t, err)
	require.Contains(t, err.Error(), "model not found or disabled")
}

func TestAIChatRejectsOversizedUserMessage(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	_, err := aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id": 1,
		"message":  strings.Repeat("x", maxAIUserMessageBytes+1),
	}))

	require.Error(t, err)
	require.Contains(t, err.Error(), "message exceeds")
}

func TestAIChatReturnsAssistantAnswerAndPersistsMessages(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "hello ops"}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	res, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "hello"}))

	require.NoError(t, err)
	require.Equal(t, "hello ops", res.Answer)
	require.NotZero(t, res.ConversationID)

	var count int64
	require.NoError(t, singleton.DB.Model(&model.AIMessage{}).Where("conversation_id = ?", res.ConversationID).Count(&count).Error)
	require.Equal(t, int64(2), count)
}

func TestAIChatSendsCurrentUserMessageOnce(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload openAIChatRequest
		require.NoError(t, json.NewDecoder(r.Body).Decode(&payload))
		count := 0
		for _, message := range payload.Messages {
			if message.Role == "user" && message.Content == "hello once" {
				count++
			}
		}
		require.Equal(t, 1, count)
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "ok"}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	_, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "hello once"}))
	require.NoError(t, err)
}

func TestAIChatConfirmModeReturnsApprovalWithoutExecuting(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant",
			ToolCalls: []openAIToolCall{{
				ID:   "call-confirm",
				Type: "function",
				Function: openAIToolCallFunc{
					Name:      "server.exec",
					Arguments: `{"server_id":7,"cmd":"echo","args":["hello"]}`,
				},
			}},
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	res, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "say hello"}))

	require.NoError(t, err)
	require.Equal(t, "approval_required", res.Status)
	require.Equal(t, "confirm", res.PermissionMode)
	require.Len(t, res.ToolCalls, 1)
	require.True(t, res.ToolCalls[0].RequiresApproval)
	require.Equal(t, "approval_required", res.ToolCalls[0].Status)
	require.NotZero(t, res.ToolCalls[0].ApprovalID)
	require.Nil(t, res.ToolCalls[0].Result)
	var approval model.AIToolApproval
	require.NoError(t, singleton.DB.First(&approval, res.ToolCalls[0].ApprovalID).Error)
	require.Equal(t, model.AIToolApprovalPending, approval.Status)
}

func TestAIChatObserverModeHidesExecTool(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload openAIChatRequest
		require.NoError(t, json.NewDecoder(r.Body).Decode(&payload))
		for _, tool := range payload.Tools {
			require.NotEqual(t, "server.exec", tool.Function.Name)
		}
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "observed"}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	res, err := aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id": modelID, "message": "inspect", "permission_mode": "observer",
	}))

	require.NoError(t, err)
	require.Equal(t, "observer", res.PermissionMode)
}

func TestAIChatPersistsAndReplaysToolHistory(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	requestCount := 0
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestCount++
		var payload openAIChatRequest
		require.NoError(t, json.NewDecoder(r.Body).Decode(&payload))
		if requestCount == 1 {
			_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
				Role: "assistant",
				ToolCalls: []openAIToolCall{{
					ID: "call-list", Type: "function",
					Function: openAIToolCallFunc{Name: "server.list", Arguments: `{}`},
				}},
			}}}})
			return
		}
		hasAssistantCall, hasToolResult := false, false
		for _, message := range payload.Messages {
			hasAssistantCall = hasAssistantCall || message.Role == "assistant" && len(message.ToolCalls) == 1 && message.ToolCalls[0].ID == "call-list"
			hasToolResult = hasToolResult || message.Role == "tool" && message.ToolCallID == "call-list"
		}
		require.True(t, hasAssistantCall)
		require.True(t, hasToolResult)
		answer := "done"
		if requestCount == 3 {
			answer = "followed"
		}
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: answer}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	res, err := aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id": modelID, "message": "list", "permission_mode": "auto",
	}))

	require.NoError(t, err)
	require.Equal(t, "done", res.Answer)
	require.Equal(t, 2, requestCount)
	var assistantToolRows int64
	require.NoError(t, singleton.DB.Model(&model.AIMessage{}).
		Where("conversation_id = ? AND role = ? AND tool_calls_json <> ''", res.ConversationID, "assistant").
		Count(&assistantToolRows).Error)
	require.Equal(t, int64(1), assistantToolRows)

	followUp, err := aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id": modelID, "conversation_id": res.ConversationID, "message": "what next", "permission_mode": "auto",
	}))
	require.NoError(t, err)
	require.Equal(t, "followed", followUp.Answer)
	require.Equal(t, 3, requestCount)
}

func TestLoadAIConversationContextKeepsNewestRows(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	conv := model.AIConversation{Common: model.Common{UserID: 100}, ModelID: 1, Title: "context"}
	require.NoError(t, singleton.DB.Create(&conv).Error)
	for i := 0; i < maxAIContextRows+5; i++ {
		require.NoError(t, singleton.DB.Create(&model.AIMessage{
			ConversationID: conv.ID,
			Role:           "user",
			Content:        fmt.Sprintf("message-%d", i),
		}).Error)
	}

	history, err := loadAIConversationContext(conv.ID)
	require.NoError(t, err)
	require.Len(t, history, maxAIContextRows)
	require.Equal(t, "message-5", history[0].Content)
	require.Equal(t, fmt.Sprintf("message-%d", maxAIContextRows+4), history[len(history)-1].Content)
}

func TestAIChatRejectsForeignConversationID(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "hello ops"}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	foreign := model.AIConversation{Common: model.Common{UserID: 200}, ModelID: modelID, Title: "foreign"}
	require.NoError(t, singleton.DB.Create(&foreign).Error)

	_, err := aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id":        modelID,
		"conversation_id": foreign.ID,
		"message":         "hello",
		"max_tool_rounds": 1,
	}))

	require.Error(t, err)
	require.Contains(t, err.Error(), "conversation not found or permission denied")
}

func TestAIChatRoundLimitStopsToolLoop(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant",
			ToolCalls: []openAIToolCall{{
				ID:   "call-1",
				Type: "function",
				Function: openAIToolCallFunc{
					Name:      "server.list",
					Arguments: `{}`,
				},
			}},
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	res, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "loop", "max_tool_rounds": 1}))

	require.NoError(t, err)
	require.Contains(t, res.Answer, "tool-call round limit")
	require.Len(t, res.ToolCalls, 1)
}
