package model

type TerminalForm struct {
	Protocol  string `json:"protocol,omitempty"`
	ServerID  uint64 `json:"server_id,omitempty"`
	ForceNew  bool   `json:"force_new,omitempty"`
	SessionID string `json:"session_id,omitempty"`
}

type CreateTerminalResponse struct {
	SessionID  string `json:"session_id,omitempty"`
	ServerID   uint64 `json:"server_id,omitempty"`
	ServerName string `json:"server_name,omitempty"`
}

type TerminalSessionInfo struct {
	ID          string `json:"id"`
	ServerID    uint64 `json:"server_id"`
	ServerName  string `json:"server_name"`
	UserID      uint64 `json:"user_id"`
	CreatedAt   int64  `json:"created_at"`
	LastActive  int64  `json:"last_active"`
	IsConnected bool   `json:"is_connected"`
	IdleSeconds int64  `json:"idle_seconds"`
}
