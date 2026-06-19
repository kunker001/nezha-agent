package model

import "github.com/gin-gonic/gin"

type PortForward struct {
	Common
	Enabled    bool   `json:"enabled"`
	Name       string `json:"name"`
	ServerID   uint64 `json:"server_id"`
	ListenPort uint16 `json:"listen_port"`
	TargetHost string `json:"target_host"`
}

func (p *PortForward) TableName() string {
	return "port_forwards"
}

func (p *PortForward) HasPermission(ctx *gin.Context) bool {
	if !p.Common.HasPermission(ctx) {
		return false
	}
	v, ok := ctx.Get(CtxKeyAPIToken)
	if !ok {
		return true
	}
	tok, ok := v.(APITokenAccessor)
	if !ok || tok == nil {
		return true
	}
	return tok.CanAccessServer(p.ServerID)
}

type PortForwardForm struct {
	Name       string `json:"name,omitempty" minLength:"1"`
	Enabled    bool   `json:"enabled,omitempty"`
	ServerID   uint64 `json:"server_id,omitempty"`
	ListenPort uint16 `json:"listen_port,omitempty"`
	TargetHost string `json:"target_host,omitempty"`
}
