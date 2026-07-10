package model

import "time"

const (
	AIToolApprovalPending   = "pending"
	AIToolApprovalExecuting = "executing"
	AIToolApprovalSucceeded = "succeeded"
	AIToolApprovalFailed    = "failed"
	AIToolApprovalDenied    = "denied"
	AIToolApprovalExpired   = "expired"
)

// AIToolApproval is the durable confirmation boundary for model-generated
// write operations. The exact tool arguments and request server scope are
// frozen before the user makes a decision, so approval cannot silently widen
// into a different command or target.
type AIToolApproval struct {
	ID                  uint64    `gorm:"primaryKey" json:"id"`
	ConversationID      uint64    `gorm:"index;not null" json:"conversation_id"`
	UserID              uint64    `gorm:"index;not null" json:"user_id"`
	BatchID             string    `gorm:"type:varchar(64);uniqueIndex:idx_ai_approval_batch_call,priority:1;not null" json:"batch_id"`
	ToolCallID          string    `gorm:"type:varchar(128);uniqueIndex:idx_ai_approval_batch_call,priority:2;not null" json:"tool_call_id"`
	ToolName            string    `gorm:"type:varchar(64);not null" json:"tool_name"`
	ToolArgsJSON        string    `gorm:"type:text;not null" json:"tool_args_json"`
	ServerIDsJSON       string    `gorm:"type:text;not null" json:"server_ids_json"`
	PermissionMode      string    `gorm:"type:varchar(16);not null" json:"permission_mode"`
	MaxToolRounds       int       `gorm:"not null;default:4" json:"max_tool_rounds"`
	Status              string    `gorm:"type:varchar(16);index;not null" json:"status"`
	DecisionReason      string    `gorm:"type:varchar(512)" json:"decision_reason,omitempty"`
	ResultJSON          string    `gorm:"type:text" json:"result_json,omitempty"`
	Error               string    `gorm:"type:text" json:"error,omitempty"`
	ContinuationClaimed bool      `gorm:"not null;default:false" json:"-"`
	ExpiresAt           time.Time `gorm:"index;not null" json:"expires_at"`
	CreatedAt           time.Time `json:"created_at"`
	UpdatedAt           time.Time `json:"updated_at"`
}

func (AIToolApproval) TableName() string { return "ai_tool_approvals" }
