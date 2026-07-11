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
	ModelID             uint64    `gorm:"index" json:"model_id"`
	Title               string    `gorm:"type:varchar(128)" json:"title,omitempty"`
	ActiveTurnID        string    `gorm:"type:varchar(64);index" json:"-"`
	ActiveTurnExpiresAt time.Time `gorm:"index" json:"-"`
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

func (AIConversation) TableName() string { return "ai_conversations" }

type AIMessage struct {
	ID               uint64 `gorm:"primaryKey" json:"id"`
	ConversationID   uint64 `gorm:"index" json:"conversation_id"`
	Role             string `gorm:"type:varchar(16);index" json:"role"`
	Content          string `gorm:"type:text" json:"content,omitempty"`
	ReasoningContent string `gorm:"type:text" json:"reasoning_content,omitempty"`
	ToolName         string `gorm:"type:varchar(64)" json:"tool_name,omitempty"`
	ToolCallID       string `gorm:"type:varchar(128)" json:"tool_call_id,omitempty"`
	ToolArgsJSON     string `gorm:"type:text" json:"tool_args_json,omitempty"`
	// ToolCallsJSON stores the complete assistant tool-call array. Keeping the
	// original assistant message is required to replay a valid OpenAI-compatible
	// conversation before the matching role=tool messages.
	ToolCallsJSON  string    `gorm:"type:text" json:"tool_calls_json,omitempty"`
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
