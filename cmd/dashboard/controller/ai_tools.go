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

const (
	aiToolServerList = "server_list"
	aiToolServerGet  = "server_get"
	aiToolServerExec = "server_exec"
)

func canonicalAIToolName(name string) string {
	switch name {
	case "server.list", aiToolServerList:
		return aiToolServerList
	case "server.get", aiToolServerGet:
		return aiToolServerGet
	case "server.exec", aiToolServerExec:
		return aiToolServerExec
	default:
		return name
	}
}

func isAIExecToolName(name string) bool {
	return canonicalAIToolName(name) == aiToolServerExec
}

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
	if a == nil {
		return true
	}
	_, ok := a[id]
	return ok
}

func aiToolDefinitions() []openAITool {
	descriptors := []mcpToolDescriptor{
		{
			Name:        aiToolServerList,
			Description: "List servers visible to the current user.",
			InputSchema: map[string]any{
				"type":       "object",
				"properties": map[string]any{},
			},
		},
		{
			Name:        aiToolServerGet,
			Description: "Get server details.",
			InputSchema: serverGetSchema(),
		},
	}
	for _, t := range buildToolDescriptors() {
		if t.Name == "server.exec" {
			t.Name = aiToolServerExec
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
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	switch canonicalAIToolName(name) {
	case aiToolServerList:
		return runAIToolServerList(c, allowed, raw)
	case aiToolServerGet:
		var args serverGetArgs
		if err := decodeToolArgs(raw, &args); err != nil {
			return nil, err
		}
		if !allowed.allows(args.ServerID) {
			return nil, errMCPPermDenied
		}
		return handleServerGet(c, raw)
	case aiToolServerExec:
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
		item := serverListItem{
			ID:         s.ID,
			Name:       s.Name,
			UUID:       s.UUID,
			Online:     online,
			LastActive: s.LastActive,
		}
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
	args, err := validateAIExecProposal(c, allowed, raw)
	if err != nil {
		return nil, err
	}
	res, err := runAIOpsServerExecRequest(c, args.ServerID, model.ExecRequest{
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

func validateAIExecProposal(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (execArgs, error) {
	var args execArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return execArgs{}, err
	}
	if args.TimeoutSeconds > mcpExecMaxTimeoutSec {
		return execArgs{}, errMCPInvalidArgs("timeout_seconds out of range; must be 1..300")
	}
	if args.Cmd == "" {
		return execArgs{}, errMCPInvalidArgs("cmd required")
	}
	if err := checkAIExecSafety(args); err != nil {
		return execArgs{}, err
	}
	if !allowed.allows(args.ServerID) {
		return execArgs{}, errMCPPermDenied
	}
	srv, err := requireDashboardServerAccess(c, args.ServerID)
	if err != nil {
		return execArgs{}, err
	}
	if err := requireAgentSupportsMCP(srv); err != nil {
		return execArgs{}, err
	}
	return args, nil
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
