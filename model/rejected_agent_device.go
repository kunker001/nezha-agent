package model

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"time"
)

// RejectedAgentDevice records an agent that reached the RPC endpoint with an
// unknown key. The key itself is never persisted; only its fingerprint and a
// short display hint are kept so an administrator can approve it safely.
type RejectedAgentDevice struct {
	ID             uint64    `gorm:"primaryKey" json:"id"`
	ClientUUID     string    `gorm:"index;not null" json:"client_uuid"`
	SecretHash     string    `gorm:"uniqueIndex;not null" json:"secret_hash"`
	SecretHint     string    `gorm:"size:32" json:"secret_hint"`
	LastIP         string    `gorm:"size:64" json:"last_ip"`
	Attempts       uint64    `gorm:"not null;default:1" json:"attempts"`
	Status         string    `gorm:"size:16;index;not null;default:'pending'" json:"status"`
	ApprovedUserID uint64    `json:"approved_user_id,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

const (
	RejectedAgentPending  = "pending"
	RejectedAgentApproved = "approved"
	RejectedAgentDenied   = "denied"
)

func AgentSecretFingerprint(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

func AgentSecretHint(secret string) string {
	secret = strings.TrimSpace(secret)
	if len(secret) <= 6 {
		return strings.Repeat("*", len(secret))
	}
	return secret[:3] + "..." + secret[len(secret)-3:]
}
