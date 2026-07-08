# AI Ops Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a built-in AI operations assistant that lets admins configure DeepSeek/OpenAI-compatible models and lets logged-in users ask the model to inspect servers and execute bounded non-interactive commands.

**Architecture:** Add persistent AI model and conversation tables, admin-only model management endpoints, an OpenAI-compatible provider client with a DeepSeek preset, and a JWT-only `/api/v1/ai/chat` controller. The chat loop exposes a small internal tool registry that reuses existing server access checks and the existing MCP command execution behavior where practical.

**Tech Stack:** Go, Gin, GORM, SQLite test fixtures, standard `net/http`, existing Nezha model/controller/singleton patterns, `testify/require`.

---

## File Structure

- Create `model/ai_model.go`: GORM entities and request/response DTOs for AI models, conversations, messages, provider constants, API key hint helper.
- Create `model/ai_model_test.go`: model-level tests for provider normalization, key hints, and API key redaction views.
- Create `cmd/dashboard/controller/ai_crypto.go`: small authenticated encryption helper for stored provider API keys.
- Create `cmd/dashboard/controller/ai_crypto_test.go`: tests for encryption round trip and wrong-secret failure.
- Create `cmd/dashboard/controller/ai_provider.go`: OpenAI-compatible request/response structs, DeepSeek preset defaults, provider HTTP client.
- Create `cmd/dashboard/controller/ai_provider_test.go`: `httptest.Server` tests for request shape, sanitized errors, and tool-call decoding.
- Create `cmd/dashboard/controller/ai_tools.go`: internal tool schemas and execution dispatch for `server.list`, `server.get`, `server.exec`.
- Create `cmd/dashboard/controller/ai_tools_test.go`: authorization and argument validation tests for internal tools.
- Create `cmd/dashboard/controller/ai_model.go`: admin model-management handlers.
- Create `cmd/dashboard/controller/ai_model_test.go`: endpoint-level model CRUD tests.
- Create `cmd/dashboard/controller/ai_chat.go`: chat endpoint, tool-calling loop, message persistence.
- Create `cmd/dashboard/controller/ai_chat_test.go`: endpoint-level chat loop, PAT rejection, disabled model, round-limit, persistence, and sanitized provider error tests.
- Modify `model/config.go`: add `EnableAIOps` with atomic mirror and accessors.
- Modify `model/setting_api.go`: expose `enable_ai_ops` in settings form/response.
- Modify `cmd/dashboard/controller/setting.go`: preserve partial update behavior for `enable_ai_ops`.
- Modify `cmd/dashboard/controller/controller.go`: register `/api/v1/ai/*` routes and `/dashboard/settings/ai` SPA fallback.
- Modify `service/singleton/singleton.go`: add new models to `AutoMigrate`.

## Task 1: AI Model And Conversation Models

**Files:**
- Create: `model/ai_model.go`
- Create: `model/ai_model_test.go`

- [ ] **Step 1: Write failing model tests**

Create `model/ai_model_test.go`:

```go
package model

import "testing"

func TestAIModelToViewRedactsAPIKey(t *testing.T) {
	m := AIModel{
		Common:           Common{ID: 7, UserID: 100},
		Name:             "DeepSeek Ops",
		Provider:         AIProviderDeepSeek,
		BaseURL:          "https://api.deepseek.com",
		Model:            "deepseek-v4-flash",
		APIKeyCiphertext: "ciphertext",
		APIKeyHint:       "sk-...1234",
		Enabled:          true,
	}

	view := m.ToView()

	if view.ID != 7 || view.UserID != 100 {
		t.Fatalf("unexpected ids in view: %+v", view)
	}
	if view.APIKeyHint != "sk-...1234" {
		t.Fatalf("expected API key hint, got %q", view.APIKeyHint)
	}
	if view.Provider != AIProviderDeepSeek || view.BaseURL != "https://api.deepseek.com" {
		t.Fatalf("unexpected provider fields: %+v", view)
	}
}

func TestAIKeyHint(t *testing.T) {
	tests := []struct {
		name string
		key  string
		want string
	}{
		{name: "empty", key: "", want: ""},
		{name: "short", key: "abcd", want: "****"},
		{name: "long", key: "sk-abcdefghijklmnopqrstuvwxyz", want: "sk-...wxyz"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := AIKeyHint(tt.key); got != tt.want {
				t.Fatalf("AIKeyHint(%q) = %q, want %q", tt.key, got, tt.want)
			}
		})
	}
}

func TestNormalizeAIProvider(t *testing.T) {
	tests := []struct {
		in       string
		want     string
		wantBool bool
	}{
		{in: "deepseek", want: AIProviderDeepSeek, wantBool: true},
		{in: "OpenAI", want: AIProviderOpenAI, wantBool: true},
		{in: " custom ", want: AIProviderCustom, wantBool: true},
		{in: "bad", want: "", wantBool: false},
	}

	for _, tt := range tests {
		got, ok := NormalizeAIProvider(tt.in)
		if got != tt.want || ok != tt.wantBool {
			t.Fatalf("NormalizeAIProvider(%q) = %q,%v want %q,%v", tt.in, got, ok, tt.want, tt.wantBool)
		}
	}
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./model -run "TestAI(ModelToViewRedactsAPIKey|KeyHint)|TestNormalizeAIProvider" -count=1
```

Expected: compile failure because `AIModel`, `AIProviderDeepSeek`, `AIKeyHint`, and `NormalizeAIProvider` do not exist.

- [ ] **Step 3: Add model structs and helpers**

Create `model/ai_model.go`:

```go
package model

import (
	"strings"
	"time"
)

const (
	AIProviderOpenAI   = "openai"
	AIProviderDeepSeek = "deepseek"
	AIProviderCustom   = "custom"
)

type AIModel struct {
	Common
	Name             string `gorm:"type:varchar(128);not null" json:"name"`
	Provider         string `gorm:"type:varchar(32);index;not null" json:"provider"`
	BaseURL          string `gorm:"type:varchar(512);not null" json:"base_url"`
	Model            string `gorm:"type:varchar(128);not null" json:"model"`
	APIKeyCiphertext string `gorm:"type:text;not null" json:"-"`
	APIKeyHint       string `gorm:"type:varchar(32)" json:"api_key_hint,omitempty"`
	Enabled          bool   `gorm:"index" json:"enabled"`
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

func (AIModel) TableName() string { return "ai_models" }

type AIModelView struct {
	ID         uint64    `json:"id"`
	UserID     uint64    `json:"user_id"`
	Name       string    `json:"name"`
	Provider   string    `json:"provider"`
	BaseURL    string    `json:"base_url"`
	Model      string    `json:"model"`
	APIKeyHint string    `json:"api_key_hint,omitempty"`
	Enabled    bool      `json:"enabled"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

func (m *AIModel) ToView() AIModelView {
	return AIModelView{
		ID:         m.ID,
		UserID:     m.UserID,
		Name:       m.Name,
		Provider:   m.Provider,
		BaseURL:    m.BaseURL,
		Model:      m.Model,
		APIKeyHint: m.APIKeyHint,
		Enabled:    m.Enabled,
		CreatedAt:  m.CreatedAt,
		UpdatedAt:  m.UpdatedAt,
	}
}

type AIModelCreateRequest struct {
	Name     string `json:"name" binding:"required,max=128"`
	Provider string `json:"provider" binding:"required,max=32"`
	BaseURL  string `json:"base_url,omitempty"`
	Model    string `json:"model" binding:"required,max=128"`
	APIKey   string `json:"api_key" binding:"required"`
	Enabled  *bool  `json:"enabled,omitempty"`
}

type AIModelUpdateRequest struct {
	Name     *string `json:"name,omitempty"`
	Provider *string `json:"provider,omitempty"`
	BaseURL  *string `json:"base_url,omitempty"`
	Model    *string `json:"model,omitempty"`
	APIKey   *string `json:"api_key,omitempty"`
	Enabled  *bool   `json:"enabled,omitempty"`
}

type AIConversation struct {
	Common
	ModelID   uint64 `gorm:"index" json:"model_id"`
	Title     string `gorm:"type:varchar(128)" json:"title,omitempty"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (AIConversation) TableName() string { return "ai_conversations" }

type AIMessage struct {
	ID             uint64    `gorm:"primaryKey" json:"id"`
	ConversationID uint64    `gorm:"index" json:"conversation_id"`
	Role           string    `gorm:"type:varchar(16);index" json:"role"`
	Content        string    `gorm:"type:text" json:"content,omitempty"`
	ToolName       string    `gorm:"type:varchar(64)" json:"tool_name,omitempty"`
	ToolCallID     string    `gorm:"type:varchar(128)" json:"tool_call_id,omitempty"`
	ToolArgsJSON   string    `gorm:"type:text" json:"tool_args_json,omitempty"`
	ToolResultJSON string    `gorm:"type:text" json:"tool_result_json,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
}

func (AIMessage) TableName() string { return "ai_messages" }

func NormalizeAIProvider(provider string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case AIProviderOpenAI:
		return AIProviderOpenAI, true
	case AIProviderDeepSeek:
		return AIProviderDeepSeek, true
	case AIProviderCustom:
		return AIProviderCustom, true
	default:
		return "", false
	}
}

func AIKeyHint(key string) string {
	key = strings.TrimSpace(key)
	if key == "" {
		return ""
	}
	if len(key) <= 4 {
		return "****"
	}
	prefix := key
	if len(prefix) > 3 {
		prefix = prefix[:3]
	}
	return prefix + "..." + key[len(key)-4:]
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run:

```powershell
go test ./model -run "TestAI(ModelToViewRedactsAPIKey|KeyHint)|TestNormalizeAIProvider" -count=1
```

Expected: `ok github.com/nezhahq/nezha/model`.

- [ ] **Step 5: Commit**

```powershell
git add model/ai_model.go model/ai_model_test.go
git commit -m "feat: add ai ops model entities"
```

## Task 2: AI Ops Config Flag And Migration

**Files:**
- Modify: `model/config.go`
- Modify: `model/setting_api.go`
- Modify: `cmd/dashboard/controller/setting.go`
- Modify: `service/singleton/singleton.go`
- Test: `cmd/dashboard/controller/setting_ai_ops_test.go`

- [ ] **Step 1: Write failing settings tests**

Create `cmd/dashboard/controller/setting_ai_ops_test.go`:

```go
package controller

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
)

func TestSettingForm_OmittedEnableAIOpsLeavesConfigUnchanged(t *testing.T) {
	var sf model.SettingForm
	require.NoError(t, json.Unmarshal([]byte(`{"site_name":"nezha"}`), &sf))
	require.Nil(t, sf.EnableAIOps)
	require.True(t, resolveSettingEnableAIOps(nil, true))
	require.False(t, resolveSettingEnableAIOps(nil, false))
}

func TestSettingForm_ExplicitEnableAIOpsDecodes(t *testing.T) {
	var sf model.SettingForm
	require.NoError(t, json.Unmarshal([]byte(`{"enable_ai_ops":true}`), &sf))
	require.NotNil(t, sf.EnableAIOps)
	require.True(t, resolveSettingEnableAIOps(sf.EnableAIOps, false))

	require.NoError(t, json.Unmarshal([]byte(`{"enable_ai_ops":false}`), &sf))
	require.NotNil(t, sf.EnableAIOps)
	require.False(t, resolveSettingEnableAIOps(sf.EnableAIOps, true))
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestSettingForm_.*EnableAIOps -count=1
```

Expected: compile failure because `EnableAIOps` and `resolveSettingEnableAIOps` do not exist.

- [ ] **Step 3: Add config fields and resolver**

Patch `model/config.go`:

```go
// In ConfigDashboard, near EnableMCP:
EnableAIOps bool `koanf:"enable_ai_ops" json:"enable_ai_ops,omitempty"`

// In Config, near mcpEnabled:
aiOpsEnabled atomic.Bool `koanf:"-" json:"-" yaml:"-"`

// In Read(), after c.mcpEnabled.Store(c.EnableMCP):
c.aiOpsEnabled.Store(c.EnableAIOps)

func (c *Config) AIOpsEnabled() bool {
	return c.aiOpsEnabled.Load()
}

func (c *Config) SetAIOpsEnabled(v bool) {
	c.aiOpsEnabled.Store(v)
}

// In save(), after c.EnableMCP = c.mcpEnabled.Load():
c.EnableAIOps = c.aiOpsEnabled.Load()
```

Patch `model/setting_api.go`:

```go
EnableAIOps *bool `json:"enable_ai_ops,omitempty" validate:"optional"`
```

Patch `cmd/dashboard/controller/setting.go`:

```go
aiOpsNext := resolveSettingEnableAIOps(sf.EnableAIOps, singleton.Conf.AIOpsEnabled())
singleton.Conf.SetAIOpsEnabled(aiOpsNext)
```

Add resolver near `resolveSettingEnableMCP`:

```go
func resolveSettingEnableAIOps(formValue *bool, current bool) bool {
	if formValue == nil {
		return current
	}
	return *formValue
}
```

Patch `service/singleton/singleton.go` AutoMigrate list to include:

```go
model.AIModel{}, model.AIConversation{}, model.AIMessage{},
```

- [ ] **Step 4: Run tests and verify they pass**

Run:

```powershell
go test ./cmd/dashboard/controller -run "TestSettingForm_.*Enable(AIOps|MCP)" -count=1
go test ./model -run "TestAI(ModelToViewRedactsAPIKey|KeyHint)|TestNormalizeAIProvider" -count=1
```

Expected: both commands pass.

- [ ] **Step 5: Commit**

```powershell
git add model/config.go model/setting_api.go cmd/dashboard/controller/setting.go cmd/dashboard/controller/setting_ai_ops_test.go service/singleton/singleton.go
git commit -m "feat: add ai ops config flag"
```

## Task 3: API Key Encryption

**Files:**
- Create: `cmd/dashboard/controller/ai_crypto.go`
- Create: `cmd/dashboard/controller/ai_crypto_test.go`

- [ ] **Step 1: Write failing crypto tests**

Create `cmd/dashboard/controller/ai_crypto_test.go`:

```go
package controller

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAIAPIKeyEncryptionRoundTrip(t *testing.T) {
	ciphertext, err := encryptAIAPIKey("jwt-secret", "sk-live-123456")
	require.NoError(t, err)
	require.NotContains(t, ciphertext, "sk-live")

	plaintext, err := decryptAIAPIKey("jwt-secret", ciphertext)
	require.NoError(t, err)
	require.Equal(t, "sk-live-123456", plaintext)
}

func TestAIAPIKeyEncryptionRejectsWrongSecret(t *testing.T) {
	ciphertext, err := encryptAIAPIKey("jwt-secret", strings.Repeat("x", 64))
	require.NoError(t, err)

	_, err = decryptAIAPIKey("other-secret", ciphertext)
	require.Error(t, err)
}

func TestAIAPIKeyEncryptionRejectsEmptyInputs(t *testing.T) {
	_, err := encryptAIAPIKey("", "sk")
	require.Error(t, err)

	_, err = encryptAIAPIKey("secret", "")
	require.Error(t, err)

	_, err = decryptAIAPIKey("secret", "")
	require.Error(t, err)
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAIAPIKeyEncryption -count=1
```

Expected: compile failure because `encryptAIAPIKey` and `decryptAIAPIKey` do not exist.

- [ ] **Step 3: Add encryption helper**

Create `cmd/dashboard/controller/ai_crypto.go`:

```go
package controller

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
)

const aiKeyCipherPrefix = "v1:"

func encryptAIAPIKey(secret, plaintext string) (string, error) {
	if secret == "" {
		return "", errors.New("encryption secret required")
	}
	if plaintext == "" {
		return "", errors.New("api key required")
	}
	key := sha256.Sum256([]byte(secret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return aiKeyCipherPrefix + base64.RawStdEncoding.EncodeToString(sealed), nil
}

func decryptAIAPIKey(secret, ciphertext string) (string, error) {
	if secret == "" {
		return "", errors.New("encryption secret required")
	}
	if ciphertext == "" {
		return "", errors.New("api key ciphertext required")
	}
	if len(ciphertext) <= len(aiKeyCipherPrefix) || ciphertext[:len(aiKeyCipherPrefix)] != aiKeyCipherPrefix {
		return "", errors.New("unsupported api key ciphertext")
	}
	raw, err := base64.RawStdEncoding.DecodeString(ciphertext[len(aiKeyCipherPrefix):])
	if err != nil {
		return "", err
	}
	key := sha256.Sum256([]byte(secret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("invalid api key ciphertext")
	}
	nonce := raw[:gcm.NonceSize()]
	body := raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, body, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAIAPIKeyEncryption -count=1
```

Expected: pass.

- [ ] **Step 5: Commit**

```powershell
git add cmd/dashboard/controller/ai_crypto.go cmd/dashboard/controller/ai_crypto_test.go
git commit -m "feat: protect ai provider api keys"
```

## Task 4: OpenAI-Compatible Provider Client

**Files:**
- Create: `cmd/dashboard/controller/ai_provider.go`
- Create: `cmd/dashboard/controller/ai_provider_test.go`

- [ ] **Step 1: Write failing provider tests**

Create `cmd/dashboard/controller/ai_provider_test.go`:

```go
package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
)

func TestAIProviderDeepSeekDefaultBaseURL(t *testing.T) {
	got := defaultAIBaseURL(model.AIProviderDeepSeek)
	require.Equal(t, "https://api.deepseek.com", got)
}

func TestOpenAICompatibleClientSendsChatCompletion(t *testing.T) {
	var gotAuth string
	var gotPath string
	var gotBody openAIChatRequest
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		require.NoError(t, json.NewDecoder(r.Body).Decode(&gotBody))
		_ = json.NewEncoder(w).Encode(openAIChatResponse{
			ID: "chatcmpl-test",
			Choices: []openAIChoice{{
				Message: openAIMessage{Role: "assistant", Content: "done"},
			}},
		})
	}))
	defer ts.Close()

	client := newOpenAICompatibleClient(ts.URL, "sk-test", http.DefaultClient)
	res, err := client.chat(t.Context(), openAIChatRequest{
		Model: "deepseek-v4-flash",
		Messages: []openAIMessage{
			{Role: "user", Content: "hello"},
		},
	})

	require.NoError(t, err)
	require.Equal(t, "Bearer sk-test", gotAuth)
	require.Equal(t, "/chat/completions", gotPath)
	require.Equal(t, "deepseek-v4-flash", gotBody.Model)
	require.Equal(t, "done", res.Choices[0].Message.Content)
}

func TestOpenAICompatibleClientSanitizesProviderErrors(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `bad key sk-secret-value`, http.StatusUnauthorized)
	}))
	defer ts.Close()

	client := newOpenAICompatibleClient(ts.URL, "sk-secret-value", http.DefaultClient)
	_, err := client.chat(t.Context(), openAIChatRequest{Model: "m", Messages: []openAIMessage{{Role: "user", Content: "x"}}})

	require.Error(t, err)
	require.Contains(t, err.Error(), "provider request failed: status 401")
	require.NotContains(t, err.Error(), "sk-secret-value")
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAIProvider -count=1
```

Expected: compile failure because provider client types and functions do not exist.

- [ ] **Step 3: Add provider client**

Create `cmd/dashboard/controller/ai_provider.go`:

```go
package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/nezhahq/nezha/model"
)

type openAIChatRequest struct {
	Model      string          `json:"model"`
	Messages   []openAIMessage `json:"messages"`
	Tools      []openAITool    `json:"tools,omitempty"`
	ToolChoice string          `json:"tool_choice,omitempty"`
}

type openAIMessage struct {
	Role       string           `json:"role"`
	Content    string           `json:"content,omitempty"`
	ToolCallID string           `json:"tool_call_id,omitempty"`
	ToolCalls  []openAIToolCall `json:"tool_calls,omitempty"`
}

type openAITool struct {
	Type     string         `json:"type"`
	Function openAIFunction `json:"function"`
}

type openAIFunction struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type openAIToolCall struct {
	ID       string             `json:"id"`
	Type     string             `json:"type"`
	Function openAIToolCallFunc `json:"function"`
}

type openAIToolCallFunc struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type openAIChatResponse struct {
	ID      string         `json:"id"`
	Choices []openAIChoice `json:"choices"`
}

type openAIChoice struct {
	Message openAIMessage `json:"message"`
}

type openAICompatibleClient struct {
	baseURL    string
	apiKey     string
	httpClient *http.Client
}

func defaultAIBaseURL(provider string) string {
	switch provider {
	case model.AIProviderDeepSeek:
		return "https://api.deepseek.com"
	default:
		return ""
	}
}

func newOpenAICompatibleClient(baseURL, apiKey string, httpClient *http.Client) *openAICompatibleClient {
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	return &openAICompatibleClient{
		baseURL:    strings.TrimRight(baseURL, "/"),
		apiKey:     apiKey,
		httpClient: httpClient,
	}
}

func (c *openAICompatibleClient) chat(ctx context.Context, payload openAIChatRequest) (*openAIChatResponse, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		msg := strings.ReplaceAll(string(snippet), c.apiKey, "[redacted]")
		return nil, fmt.Errorf("provider request failed: status %d: %s", resp.StatusCode, strings.TrimSpace(msg))
	}
	var out openAIChatResponse
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return nil, err
	}
	if len(out.Choices) == 0 {
		return nil, fmt.Errorf("provider returned no choices")
	}
	return &out, nil
}
```

- [ ] **Step 4: Run tests and verify they pass**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAIProvider -count=1
```

Expected: pass.

- [ ] **Step 5: Commit**

```powershell
git add cmd/dashboard/controller/ai_provider.go cmd/dashboard/controller/ai_provider_test.go
git commit -m "feat: add ai provider client"
```

## Task 5: Internal AI Tools

**Files:**
- Create: `cmd/dashboard/controller/ai_tools.go`
- Create: `cmd/dashboard/controller/ai_tools_test.go`
- Modify: `cmd/dashboard/controller/mcp_tools_exec.go`

- [ ] **Step 1: Write failing internal tool tests**

Create `cmd/dashboard/controller/ai_tools_test.go`:

```go
package controller

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
)

func TestAIToolServerListRespectsUserPermissionAndAllowedServers(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()

	ctx, _ := mcpCallCtx(t, nil, uid, nil)
	allowed := newAIServerAllowList([]uint64{7})
	result, err := runAITool(ctx, allowed, "server.list", json.RawMessage(`{}`))

	require.NoError(t, err)
	b, _ := json.Marshal(result)
	require.Contains(t, string(b), `"id":7`)
}

func TestAIToolServerGetRejectsDisallowedServer(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()

	ctx, _ := mcpCallCtx(t, nil, uid, nil)
	allowed := newAIServerAllowList([]uint64{99})
	_, err := runAITool(ctx, allowed, "server.get", json.RawMessage(`{"server_id":7}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "permission denied")
}

func TestAIToolServerExecRejectsOutOfRangeTimeoutBeforeRPC(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()

	ctx, _ := mcpCallCtx(t, nil, uid, nil)
	allowed := newAIServerAllowList([]uint64{7})
	_, err := runAITool(ctx, allowed, "server.exec", json.RawMessage(`{"server_id":7,"cmd":"echo","timeout_seconds":301}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "timeout_seconds")
}

func TestAIToolUnknownToolFailsClosed(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()

	ctx, _ := mcpCallCtx(t, nil, uid, nil)
	_, err := runAITool(ctx, newAIServerAllowList(nil), "fs.write", json.RawMessage(`{}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "unknown ai tool")
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAITool -count=1
```

Expected: compile failure because `runAITool` and `newAIServerAllowList` do not exist.

- [ ] **Step 3: Extract reusable exec helper**

Patch `cmd/dashboard/controller/mcp_tools_exec.go` by adding:

```go
func runServerExecRequest(c *gin.Context, serverID uint64, req model.ExecRequest, reqTimeoutSec uint32) (*model.ExecResult, error) {
	timeout := callAgentTimeout(reqTimeoutSec, 30)
	raw, err := rpc.CallAgent(c.Request.Context(), serverID, model.TaskTypeExec, req, timeout)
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
```

Then replace the bottom of `handleServerExec` with:

```go
res, err := runServerExecRequest(c, args.ServerID, req, args.TimeoutSeconds)
if err != nil {
	return nil, err
}
return *res, nil
```

- [ ] **Step 4: Add internal tool registry**

Create `cmd/dashboard/controller/ai_tools.go`:

```go
package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

type aiServerAllowList map[uint64]struct{}

func newAIServerAllowList(ids []uint64) aiServerAllowList {
	if len(ids) == 0 {
		return nil
	}
	out := make(aiServerAllowList, len(ids))
	for _, id := range ids {
		if id != 0 {
			out[id] = struct{}{}
		}
	}
	return out
}

func (a aiServerAllowList) allows(id uint64) bool {
	if len(a) == 0 {
		return true
	}
	_, ok := a[id]
	return ok
}

func aiToolDefinitions() []openAITool {
	descriptors := []mcpToolDescriptor{
		{Name: "server.list", Description: "List servers visible to the current user.", InputSchema: map[string]any{"type": "object", "properties": map[string]any{}}},
		{Name: "server.get", Description: "Get server details.", InputSchema: serverGetSchema()},
	}
	for _, t := range buildToolDescriptors() {
		if t.Name == "server.exec" {
			descriptors = append(descriptors, t)
			break
		}
	}
	out := make([]openAITool, 0, len(descriptors))
	for _, d := range descriptors {
		out = append(out, openAITool{
			Type: "function",
			Function: openAIFunction{
				Name:        d.Name,
				Description: d.Description,
				Parameters:  d.InputSchema,
			},
		})
	}
	return out
}

func runAITool(c *gin.Context, allowed aiServerAllowList, name string, raw json.RawMessage) (any, error) {
	switch name {
	case "server.list":
		return runAIToolServerList(c, allowed, raw)
	case "server.get":
		var args serverGetArgs
		if err := decodeToolArgs(raw, &args); err != nil {
			return nil, err
		}
		if !allowed.allows(args.ServerID) {
			return nil, errMCPPermDenied
		}
		return handleServerGet(c, raw)
	case "server.exec":
		return runAIToolServerExec(c, allowed, raw)
	default:
		return nil, fmt.Errorf("unknown ai tool: %s", name)
	}
}

func runAIToolServerList(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (any, error) {
	var args serverListArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return nil, err
	}
	slist := singleton.ServerShared.GetSortedList()
	now := time.Now()
	const onlineWindow = 30 * time.Second
	out := make([]serverListItem, 0, len(slist))
	for _, s := range slist {
		if s == nil || !allowed.allows(s.ID) || !s.HasPermission(c) {
			continue
		}
		online := !s.LastActive.IsZero() && now.Sub(s.LastActive) < onlineWindow
		if args.OnlineOnly && !online {
			continue
		}
		item := serverListItem{ID: s.ID, Name: s.Name, UUID: s.UUID, Online: online, LastActive: s.LastActive}
		if s.Host != nil {
			item.Platform = s.Host.Platform
			item.Arch = s.Host.Arch
		}
		if s.GeoIP != nil {
			item.IPv4 = s.GeoIP.IP.IPv4Addr
			item.IPv6 = s.GeoIP.IP.IPv6Addr
		}
		out = append(out, item)
	}
	return serverListResult{Servers: out, Count: len(out)}, nil
}

func runAIToolServerExec(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (any, error) {
	var args execArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return nil, err
	}
	if args.TimeoutSeconds > mcpExecMaxTimeoutSec {
		return nil, errMCPInvalidArgs("timeout_seconds out of range; must be 1..300")
	}
	if args.Cmd == "" {
		return nil, errMCPInvalidArgs("cmd required")
	}
	if !allowed.allows(args.ServerID) {
		return nil, errMCPPermDenied
	}
	srv, err := requireDashboardServerAccess(c, args.ServerID)
	if err != nil {
		return nil, err
	}
	if err := requireAgentSupportsMCP(srv); err != nil {
		return nil, err
	}
	res, err := runServerExecRequest(c, args.ServerID, model.ExecRequest{
		Cmd:            args.Cmd,
		Args:           args.Args,
		Cwd:            args.Cwd,
		Env:            args.Env,
		TimeoutSeconds: args.TimeoutSeconds,
		Stdin:          args.Stdin,
		MaxOutputBytes: args.MaxOutputBytes,
	}, args.TimeoutSeconds)
	if err != nil {
		return nil, err
	}
	return *res, nil
}

func requireDashboardServerAccess(c *gin.Context, serverID uint64) (*model.Server, error) {
	if serverID == 0 {
		return nil, errMCPInvalidArgs("server_id required")
	}
	server, _ := singleton.ServerShared.Get(serverID)
	if server == nil {
		return nil, errMCPServerOffline
	}
	if !server.HasPermission(c) {
		return nil, errMCPPermDenied
	}
	if c.Request == nil {
		return nil, errors.New("request context required")
	}
	return server, nil
}
```

- [ ] **Step 5: Run tests and verify they pass**

Run:

```powershell
go test ./cmd/dashboard/controller -run "TestAITool|TestServerExec_Rejects" -count=1
```

Expected: pass.

- [ ] **Step 6: Commit**

```powershell
git add cmd/dashboard/controller/ai_tools.go cmd/dashboard/controller/ai_tools_test.go cmd/dashboard/controller/mcp_tools_exec.go
git commit -m "feat: add ai ops internal tools"
```

## Task 6: AI Model Management Endpoints

**Files:**
- Create: `cmd/dashboard/controller/ai_model.go`
- Create: `cmd/dashboard/controller/ai_model_test.go`
- Modify: `cmd/dashboard/controller/controller.go`

- [ ] **Step 1: Write failing model handler tests**

Create `cmd/dashboard/controller/ai_model_test.go`:

```go
package controller

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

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
	cleanup, _ := setupMCPTest(t)
	defer cleanup()
	singleton.Conf.JWTSecretKey = "jwt-secret"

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
	cleanup, _ := setupMCPTest(t)
	defer cleanup()
	singleton.Conf.JWTSecretKey = "jwt-secret"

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
	cleanup, _ := setupMCPTest(t)
	defer cleanup()
	require.NoError(t, singleton.DB.AutoMigrate(&model.AIModel{}))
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
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./cmd/dashboard/controller -run "Test(CreateAIModel|ListAIModels)" -count=1
```

Expected: compile failure because handlers do not exist.

- [ ] **Step 3: Add handlers**

Create `cmd/dashboard/controller/ai_model.go`:

```go
package controller

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func listAIModels(c *gin.Context) ([]model.AIModelView, error) {
	var rows []model.AIModel
	if err := singleton.DB.Order("id DESC").Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	out := make([]model.AIModelView, 0, len(rows))
	for i := range rows {
		out = append(out, rows[i].ToView())
	}
	return out, nil
}

func createAIModel(c *gin.Context) (*model.AIModelView, error) {
	var req model.AIModelCreateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		return nil, err
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Model = strings.TrimSpace(req.Model)
	req.APIKey = strings.TrimSpace(req.APIKey)
	if req.Name == "" {
		return nil, errors.New("name required")
	}
	provider, ok := model.NormalizeAIProvider(req.Provider)
	if !ok {
		return nil, errors.New("unknown provider: " + req.Provider)
	}
	baseURL := strings.TrimSpace(req.BaseURL)
	if baseURL == "" {
		baseURL = defaultAIBaseURL(provider)
	}
	if baseURL == "" {
		return nil, errors.New("base_url required")
	}
	if req.Model == "" {
		return nil, errors.New("model required")
	}
	if req.APIKey == "" {
		return nil, errors.New("api_key required")
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	ciphertext, err := encryptAIAPIKey(singleton.Conf.JWTSecretKey, req.APIKey)
	if err != nil {
		return nil, err
	}
	row := model.AIModel{
		Common:           model.Common{UserID: getUid(c)},
		Name:             req.Name,
		Provider:         provider,
		BaseURL:          baseURL,
		Model:            req.Model,
		APIKeyCiphertext: ciphertext,
		APIKeyHint:       model.AIKeyHint(req.APIKey),
		Enabled:          enabled,
	}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	view := row.ToView()
	return &view, nil
}

func updateAIModel(c *gin.Context) (*model.AIModelView, error) {
	var row model.AIModel
	if err := singleton.DB.First(&row, c.Param("id")).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	var req model.AIModelUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		return nil, err
	}
	if req.Name != nil {
		row.Name = strings.TrimSpace(*req.Name)
	}
	if req.Provider != nil {
		provider, ok := model.NormalizeAIProvider(*req.Provider)
		if !ok {
			return nil, errors.New("unknown provider: " + *req.Provider)
		}
		row.Provider = provider
		if row.BaseURL == "" {
			row.BaseURL = defaultAIBaseURL(provider)
		}
	}
	if req.BaseURL != nil {
		row.BaseURL = strings.TrimSpace(*req.BaseURL)
	}
	if req.Model != nil {
		row.Model = strings.TrimSpace(*req.Model)
	}
	if req.APIKey != nil {
		key := strings.TrimSpace(*req.APIKey)
		if key == "" {
			return nil, errors.New("api_key required")
		}
		ciphertext, err := encryptAIAPIKey(singleton.Conf.JWTSecretKey, key)
		if err != nil {
			return nil, err
		}
		row.APIKeyCiphertext = ciphertext
		row.APIKeyHint = model.AIKeyHint(key)
	}
	if req.Enabled != nil {
		row.Enabled = *req.Enabled
	}
	if row.Name == "" || row.BaseURL == "" || row.Model == "" {
		return nil, errors.New("name, base_url and model are required")
	}
	if err := singleton.DB.Save(&row).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	view := row.ToView()
	return &view, nil
}

func deleteAIModel(c *gin.Context) (any, error) {
	res := singleton.DB.Delete(&model.AIModel{}, c.Param("id"))
	if res.Error != nil {
		return nil, newGormError("%v", res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, errors.New("not found")
	}
	return nil, nil
}
```

- [ ] **Step 4: Register routes**

Patch `cmd/dashboard/controller/controller.go` inside the admin section:

```go
auth.GET("/ai/models", restScopeMiddleware(model.ScopeAdminAll), adminHandler(listAIModels))
auth.POST("/ai/models", restScopeMiddleware(model.ScopeAdminAll), adminHandler(createAIModel))
auth.PATCH("/ai/models/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(updateAIModel))
auth.DELETE("/ai/models/:id", restScopeMiddleware(model.ScopeAdminAll), adminHandler(deleteAIModel))
```

- [ ] **Step 5: Run tests and verify they pass**

Run:

```powershell
go test ./cmd/dashboard/controller -run "Test(CreateAIModel|ListAIModels)" -count=1
```

Expected: pass.

- [ ] **Step 6: Commit**

```powershell
git add cmd/dashboard/controller/ai_model.go cmd/dashboard/controller/ai_model_test.go cmd/dashboard/controller/controller.go
git commit -m "feat: add ai model management"
```

## Task 7: AI Chat Endpoint And Tool Loop

**Files:**
- Create: `cmd/dashboard/controller/ai_chat.go`
- Create: `cmd/dashboard/controller/ai_chat_test.go`
- Modify: `cmd/dashboard/controller/controller.go`

- [ ] **Step 1: Write failing chat tests**

Create `cmd/dashboard/controller/ai_chat_test.go`:

```go
package controller

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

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
	singleton.Conf.JWTSecretKey = "jwt-secret"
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
	cleanup, uid := setupMCPTest(t)
	defer cleanup()

	c := aiChatCtx(t, uid, map[string]any{"model_id": 1, "message": "hi"})
	c.Set(apiTokenCtxKey, &model.APIToken{ID: 1})

	_, err := aiChat(c)
	require.Error(t, err)
	require.Contains(t, err.Error(), "not accessible by api token")
}

func TestAIChatRejectsDisabledModel(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()
	require.NoError(t, singleton.DB.AutoMigrate(&model.AIModel{}, &model.AIConversation{}, &model.AIMessage{}))
	modelID := createEncryptedAIModelForTest(t, "http://example.test", false)

	_, err := aiChat(aiChatCtx(t, uid, map[string]any{"model_id": modelID, "message": "hi"}))

	require.Error(t, err)
	require.Contains(t, err.Error(), "model not found or disabled")
}

func TestAIChatReturnsAssistantAnswerAndPersistsMessages(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()
	require.NoError(t, singleton.DB.AutoMigrate(&model.AIModel{}, &model.AIConversation{}, &model.AIMessage{}))
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "hello ops"}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	res, err := aiChat(aiChatCtx(t, uid, map[string]any{"model_id": modelID, "message": "hello"}))

	require.NoError(t, err)
	require.Equal(t, "hello ops", res.Answer)
	require.NotZero(t, res.ConversationID)

	var count int64
	require.NoError(t, singleton.DB.Model(&model.AIMessage{}).Where("conversation_id = ?", res.ConversationID).Count(&count).Error)
	require.Equal(t, int64(2), count)
}

func TestAIChatRoundLimitStopsToolLoop(t *testing.T) {
	cleanup, uid := setupMCPTest(t)
	defer cleanup()
	require.NoError(t, singleton.DB.AutoMigrate(&model.AIModel{}, &model.AIConversation{}, &model.AIMessage{}))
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

	res, err := aiChat(aiChatCtx(t, uid, map[string]any{"model_id": modelID, "message": "loop", "max_tool_rounds": 1}))

	require.NoError(t, err)
	require.Contains(t, res.Answer, "tool-call round limit")
	require.Len(t, res.ToolCalls, 1)
}
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAIChat -count=1
```

Expected: compile failure because `aiChat`, request/response types, and chat loop do not exist.

- [ ] **Step 3: Add chat handler**

Create `cmd/dashboard/controller/ai_chat.go`:

```go
package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

const (
	defaultAIToolRounds = 4
	maxAIToolRounds     = 8
)

type aiChatRequest struct {
	ModelID       uint64   `json:"model_id" binding:"required"`
	ConversationID uint64 `json:"conversation_id,omitempty"`
	Message       string   `json:"message" binding:"required"`
	ServerIDs     []uint64 `json:"server_ids,omitempty"`
	MaxToolRounds int      `json:"max_tool_rounds,omitempty"`
}

type aiChatToolCallView struct {
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments"`
	Result    any             `json:"result,omitempty"`
	Error     string          `json:"error,omitempty"`
}

type aiChatResponse struct {
	ConversationID uint64               `json:"conversation_id"`
	Answer         string               `json:"answer"`
	ToolCalls      []aiChatToolCallView `json:"tool_calls,omitempty"`
}

func aiChat(c *gin.Context) (*aiChatResponse, error) {
	if APITokenFromContext(c) != nil {
		return nil, errors.New("this endpoint is not accessible by api token")
	}
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	var req aiChatRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		return nil, err
	}
	req.Message = strings.TrimSpace(req.Message)
	if req.Message == "" {
		return nil, errors.New("message required")
	}
	rounds := req.MaxToolRounds
	if rounds == 0 {
		rounds = defaultAIToolRounds
	}
	if rounds < 0 || rounds > maxAIToolRounds {
		return nil, fmt.Errorf("max_tool_rounds must be 1..%d", maxAIToolRounds)
	}

	var aiModel model.AIModel
	if err := singleton.DB.Where("id = ? AND enabled = ?", req.ModelID, true).First(&aiModel).Error; err != nil {
		return nil, errors.New("model not found or disabled")
	}
	apiKey, err := decryptAIAPIKey(singleton.Conf.JWTSecretKey, aiModel.APIKeyCiphertext)
	if err != nil {
		return nil, errors.New("failed to decrypt model api key")
	}
	convID, err := ensureAIConversation(c, req, aiModel.ID)
	if err != nil {
		return nil, err
	}
	if err := persistAIMessage(convID, "user", req.Message, "", "", nil, nil); err != nil {
		return nil, err
	}

	messages := []openAIMessage{
		{Role: "system", Content: "You are Nezha AI Ops. Use tools before claiming server facts or command results. Keep commands non-interactive and bounded."},
		{Role: "user", Content: req.Message},
	}
	client := newOpenAICompatibleClient(aiModel.BaseURL, apiKey, http.DefaultClient)
	allowed := newAIServerAllowList(req.ServerIDs)
	out := &aiChatResponse{ConversationID: convID}

	for round := 0; round <= rounds; round++ {
		res, err := client.chat(c.Request.Context(), openAIChatRequest{
			Model:      aiModel.Model,
			Messages:   messages,
			Tools:      aiToolDefinitions(),
			ToolChoice: "auto",
		})
		if err != nil {
			return nil, err
		}
		msg := res.Choices[0].Message
		if len(msg.ToolCalls) == 0 {
			out.Answer = msg.Content
			if err := persistAIMessage(convID, "assistant", msg.Content, "", "", nil, nil); err != nil {
				return nil, err
			}
			return out, nil
		}
		if round == rounds {
			out.Answer = "Stopped because the tool-call round limit was reached."
			if err := persistAIMessage(convID, "assistant", out.Answer, "", "", nil, nil); err != nil {
				return nil, err
			}
			return out, nil
		}
		messages = append(messages, msg)
		for _, tc := range msg.ToolCalls {
			args := json.RawMessage(tc.Function.Arguments)
			result, runErr := runAITool(c, allowed, tc.Function.Name, args)
			view := aiChatToolCallView{Name: tc.Function.Name, Arguments: args, Result: result}
			var toolContent string
			if runErr != nil {
				view.Error = runErr.Error()
				toolContent = runErr.Error()
			} else {
				raw, _ := json.Marshal(result)
				toolContent = string(raw)
			}
			out.ToolCalls = append(out.ToolCalls, view)
			if err := persistAIMessage(convID, "tool", toolContent, tc.Function.Name, tc.ID, args, result); err != nil {
				return nil, err
			}
			messages = append(messages, openAIMessage{Role: "tool", ToolCallID: tc.ID, Content: toolContent})
		}
	}
	return out, nil
}

func ensureAIConversation(c *gin.Context, req aiChatRequest, modelID uint64) (uint64, error) {
	if req.ConversationID != 0 {
		return req.ConversationID, nil
	}
	title := req.Message
	if len(title) > 128 {
		title = title[:128]
	}
	row := model.AIConversation{Common: model.Common{UserID: getUid(c)}, ModelID: modelID, Title: title}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return 0, newGormError("%v", err)
	}
	return row.ID, nil
}

func persistAIMessage(convID uint64, role, content, toolName, toolCallID string, args json.RawMessage, result any) error {
	var resultJSON string
	if result != nil {
		raw, _ := json.Marshal(result)
		resultJSON = string(raw)
	}
	row := model.AIMessage{
		ConversationID: convID,
		Role:           role,
		Content:        content,
		ToolName:       toolName,
		ToolCallID:     toolCallID,
		ToolArgsJSON:   string(args),
		ToolResultJSON: resultJSON,
	}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return newGormError("%v", err)
	}
	return nil
}
```

- [ ] **Step 4: Register chat route**

Patch `cmd/dashboard/controller/controller.go`:

```go
auth.POST("/ai/chat", restPATForbiddenMiddleware(), commonHandler(aiChat))
```

Register it inside the JWT-authenticated `auth` group. Do not add a PAT scope route for this endpoint.

- [ ] **Step 5: Run tests and verify they pass**

Run:

```powershell
go test ./cmd/dashboard/controller -run TestAIChat -count=1
```

Expected: pass.

- [ ] **Step 6: Commit**

```powershell
git add cmd/dashboard/controller/ai_chat.go cmd/dashboard/controller/ai_chat_test.go cmd/dashboard/controller/controller.go
git commit -m "feat: add ai ops chat endpoint"
```

## Task 8: Final Wiring, Route Docs, And Regression Suite

**Files:**
- Modify: `cmd/dashboard/controller/controller.go`
- Modify: `cmd/dashboard/controller/scope_doc.go`
- Modify: `cmd/dashboard/controller/scope_doc_consistency_test.go`
- Modify: `docs/superpowers/specs/2026-07-08-ai-ops-model-design.md`

- [ ] **Step 1: Add fallback route and scope docs**

Patch `fallbackToFrontend` registry in `cmd/dashboard/controller/controller.go`:

```go
regexp.MustCompile(`^/dashboard/settings/ai$`),
```

Patch `cmd/dashboard/controller/scope_doc.go` admin section:

```go
//	GET    /api/v1/ai/models                         nezha:admin:*
//	POST   /api/v1/ai/models                         nezha:admin:*
//	PATCH  /api/v1/ai/models/{id}                    nezha:admin:*
//	DELETE /api/v1/ai/models/{id}                    nezha:admin:*
```

Patch `cmd/dashboard/controller/scope_doc_consistency_test.go` expected route list with the same four model-management entries. Do not add `/api/v1/ai/chat` to PAT scope docs because it explicitly rejects PAT callers.

- [ ] **Step 2: Run focused regression tests**

Run:

```powershell
go test ./model -run "TestAI|TestNormalizeAIProvider" -count=1
go test ./cmd/dashboard/controller -run "TestAI|TestSettingForm_.*Enable(AIOps|MCP)|TestScopeDoc" -count=1
```

Expected: pass.

- [ ] **Step 3: Run broader backend tests**

Run:

```powershell
go test ./cmd/dashboard/controller ./model ./service/singleton ./service/rpc -count=1
```

Expected: pass.

- [ ] **Step 4: Update spec status**

Append this short implementation note to `docs/superpowers/specs/2026-07-08-ai-ops-model-design.md`:

```markdown
## Implementation Status

Implemented in backend MVP with admin model management, DeepSeek/OpenAI-compatible provider calls, JWT-only chat, internal server tools, command execution guardrails, and persisted conversation/tool records.
```

- [ ] **Step 5: Commit**

```powershell
git add cmd/dashboard/controller/controller.go cmd/dashboard/controller/scope_doc.go cmd/dashboard/controller/scope_doc_consistency_test.go docs/superpowers/specs/2026-07-08-ai-ops-model-design.md
git commit -m "docs: document ai ops routes"
```

## Final Verification

- [ ] Run all changed-package tests:

```powershell
go test ./model ./cmd/dashboard/controller ./service/singleton ./service/rpc -count=1
```

Expected: all packages pass.

- [ ] Check worktree state:

```powershell
git status --short
```

Expected: only pre-existing local files may remain untracked, such as `data/config.yaml`, `data/sqlite.db`, `err.log`, and `out.log`.

- [ ] Summarize completed commits and mention any skipped frontend work.

## Plan Self-Review

Spec coverage:

- Model profiles: Task 1 and Task 6.
- DeepSeek preset and OpenAI-compatible provider calls: Task 4 and Task 6.
- Chat request and tool loop: Task 7.
- Server tools and command execution constraints: Task 5.
- JWT-only chat and PAT rejection: Task 7.
- Separate `enable_ai_ops` flag: Task 2.
- Persistence for conversations and tool records: Task 1 and Task 7.
- Sanitized provider errors and protected API keys: Task 3 and Task 4.
- Route registration and scope docs: Task 6 and Task 8.

Completion scan: no unresolved markers are intentionally left in this plan.

Type consistency: DTO names, handler names, provider structs, and helper names are defined before subsequent tasks reference them.
