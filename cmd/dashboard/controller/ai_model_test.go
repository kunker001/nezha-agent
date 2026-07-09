package controller

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func setupAIModelHandlerTest(t *testing.T) func() {
	t.Helper()
	originalDB := singleton.DB
	originalConf := singleton.Conf
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.AIModel{}))
	singleton.DB = db
	singleton.Conf = &singleton.ConfigClass{Config: &model.Config{JWTSecretKey: "jwt-secret"}}
	return func() {
		singleton.DB = originalDB
		singleton.Conf = originalConf
	}
}

func aiAdminCtx(t *testing.T, body any) *gin.Context {
	t.Helper()
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	raw, _ := json.Marshal(body)
	c.Request = httptest.NewRequest("POST", "/api/v1/ai/models", bytes.NewReader(raw))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleAdmin})
	return c
}

func TestCreateAIModelDeepSeekPresetAndRedaction(t *testing.T) {
	cleanup := setupAIModelHandlerTest(t)
	defer cleanup()

	res, err := createAIModel(aiAdminCtx(t, model.AIModelCreateRequest{
		Name:     "DeepSeek",
		Provider: model.AIProviderDeepSeek,
		Model:    "deepseek-v4-flash",
		APIKey:   "sk-deepseek-123456",
	}))

	require.NoError(t, err)
	require.Equal(t, "https://api.deepseek.com", res.BaseURL)
	require.Equal(t, "sk-...3456", res.APIKeyHint)

	var row model.AIModel
	require.NoError(t, singleton.DB.First(&row, res.ID).Error)
	require.NotContains(t, row.APIKeyCiphertext, "sk-deepseek")
}

func TestCreateAIModelRejectsInvalidProvider(t *testing.T) {
	cleanup := setupAIModelHandlerTest(t)
	defer cleanup()

	_, err := createAIModel(aiAdminCtx(t, model.AIModelCreateRequest{
		Name:     "Bad",
		Provider: "bad",
		Model:    "m",
		APIKey:   "sk",
	}))

	require.Error(t, err)
	require.Contains(t, err.Error(), "unknown provider")
}

func TestListAIModelsRedactsKeys(t *testing.T) {
	cleanup := setupAIModelHandlerTest(t)
	defer cleanup()
	require.NoError(t, singleton.DB.Create(&model.AIModel{
		Common:           model.Common{UserID: 100},
		Name:             "Custom",
		Provider:         model.AIProviderCustom,
		BaseURL:          "http://example.test",
		Model:            "m",
		APIKeyCiphertext: "cipher",
		APIKeyHint:       "sk-...0000",
		Enabled:          true,
	}).Error)

	c := aiAdminCtx(t, nil)
	res, err := listAIModels(c)

	require.NoError(t, err)
	require.Len(t, res, 1)
	require.Equal(t, "sk-...0000", res[0].APIKeyHint)
}
