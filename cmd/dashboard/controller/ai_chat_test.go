package controller

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func setupAIChatTest(t *testing.T) func() {
	t.Helper()
	originalDB := singleton.DB
	originalConf := singleton.Conf
	originalServer := singleton.ServerShared
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.AIModel{}, &model.AIConversation{}, &model.AIMessage{}))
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

func TestAIChatRejectsDisabledModel(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	modelID := createEncryptedAIModelForTest(t, "http://example.test", false)

	_, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "hi"}))

	require.Error(t, err)
	require.Contains(t, err.Error(), "model not found or disabled")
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
