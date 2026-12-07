package controller

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/rpc"
	"github.com/nezhahq/nezha/service/singleton"
)

type aiServerAllowList map[uint64]struct{}

const (
	aiToolServerList = "server_list"
	aiToolServerGet  = "server_get"
	aiToolServerExec = "server_exec"
	aiToolFsList     = "fs_list"
	aiToolFsRead     = "fs_read"
	aiToolFsWrite    = "fs_write"
	aiToolFsDelete   = "fs_delete"
)

func canonicalAIToolName(name string) string {
	switch name {
	case "server.list", aiToolServerList:
		return aiToolServerList
	case "server.get", aiToolServerGet:
		return aiToolServerGet
	case "server.exec", aiToolServerExec:
		return aiToolServerExec
	case "fs.list", aiToolFsList:
		return aiToolFsList
	case "fs.read", aiToolFsRead:
		return aiToolFsRead
	case "fs.write", aiToolFsWrite:
		return aiToolFsWrite
	case "fs.delete", aiToolFsDelete:
		return aiToolFsDelete
	default:
		return name
	}
}

func isAIExecToolName(name string) bool {
	return canonicalAIToolName(name) == aiToolServerExec
}

// isAIWriteToolName classifies tools that mutate server state or execute
// commands (analogous to Netcatty's write-tool approval policy). These tools
// are hidden/blocked in observer mode and require explicit user approval in
// confirm mode.
func isAIWriteToolName(name string) bool {
	switch canonicalAIToolName(name) {
	case aiToolServerExec, aiToolFsWrite, aiToolFsDelete:
		return true
	default:
		return false
	}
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
	mcpToAI := map[string]string{
		"server.exec": aiToolServerExec,
		"fs.list":     aiToolFsList,
		"fs.read":     aiToolFsRead,
		"fs.write":    aiToolFsWrite,
		"fs.delete":   aiToolFsDelete,
	}
	for _, t := range buildToolDescriptors() {
		if aiName, ok := mcpToAI[t.Name]; ok {
			t.Name = aiName
			descriptors = append(descriptors, t)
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
	case aiToolFsList:
		return runAIToolFsList(c, allowed, raw)
	case aiToolFsRead:
		return runAIToolFsRead(c, allowed, raw)
	case aiToolFsWrite:
		return runAIToolFsWrite(c, allowed, raw)
	case aiToolFsDelete:
		return runAIToolFsDelete(c, allowed, raw)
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

func validateAIWriteToolProposal(c *gin.Context, allowed aiServerAllowList, name string, raw json.RawMessage) error {
	switch canonicalAIToolName(name) {
	case aiToolServerExec:
		_, err := validateAIExecProposal(c, allowed, raw)
		return err
	case aiToolFsWrite:
		_, err := validateAIFsWriteProposal(c, allowed, raw)
		return err
	case aiToolFsDelete:
		_, err := validateAIFsDeleteProposal(c, allowed, raw)
		return err
	default:
		return fmt.Errorf("unsupported write tool: %s", name)
	}
}

func runAIToolFsList(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (any, error) {
	var args fsListArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return nil, err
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
	if err := validateTransferPath(args.Path); err != nil {
		return nil, err
	}
	out, err := rpc.CallAgentForAIOps(c.Request.Context(), args.ServerID, model.TaskTypeFsList,
		model.FsListRequest{Path: args.Path, ShowHidden: args.ShowHidden}, fsCallTimeout)
	if err != nil {
		return nil, err
	}
	var res model.FsListResult
	if err := json.Unmarshal(out, &res); err != nil {
		return nil, err
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return res, nil
}

func runAIToolFsRead(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (any, error) {
	var args fsReadArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return nil, err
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
	if err := validateTransferPath(args.Path); err != nil {
		return nil, err
	}
	if args.Offset < 0 {
		return nil, errMCPInvalidArgs("offset must be >= 0")
	}
	if args.Length < 0 {
		return nil, errMCPInvalidArgs("length must be >= 0")
	}
	if len(args.Encoding) > maxFsOptionLen {
		return nil, errMCPInvalidArgs("encoding too long")
	}
	out, err := rpc.CallAgentForAIOps(c.Request.Context(), args.ServerID, model.TaskTypeFsRead,
		model.FsReadRequest{
			Path:     args.Path,
			Offset:   args.Offset,
			Length:   args.Length,
			Encoding: args.Encoding,
		}, fsCallTimeout)
	if err != nil {
		return nil, err
	}
	var res model.FsReadResult
	if err := json.Unmarshal(out, &res); err != nil {
		return nil, err
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return res, nil
}

func validateAIFsWriteProposal(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (fsWriteArgs, error) {
	var args fsWriteArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return fsWriteArgs{}, err
	}
	if !allowed.allows(args.ServerID) {
		return fsWriteArgs{}, errMCPPermDenied
	}
	srv, err := requireDashboardServerAccess(c, args.ServerID)
	if err != nil {
		return fsWriteArgs{}, err
	}
	if err := requireAgentSupportsMCP(srv); err != nil {
		return fsWriteArgs{}, err
	}
	if err := validateTransferPath(args.Path); err != nil {
		return fsWriteArgs{}, err
	}
	if len(args.Content) > mcpMaxInlineArgBytes {
		return fsWriteArgs{}, errMCPInvalidArgs("content too large")
	}
	if len(args.Encoding) > maxFsOptionLen {
		return fsWriteArgs{}, errMCPInvalidArgs("encoding too long")
	}
	if len(args.Mode) > maxFsOptionLen {
		return fsWriteArgs{}, errMCPInvalidArgs("mode too long")
	}
	if args.IfMatchSHA256 != "" {
		if _, decErr := hex.DecodeString(args.IfMatchSHA256); decErr != nil || len(args.IfMatchSHA256) != 64 {
			return fsWriteArgs{}, errMCPInvalidArgs("if_match_sha256 must be 64 hex chars")
		}
	}
	return args, nil
}

func runAIToolFsWrite(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (any, error) {
	args, err := validateAIFsWriteProposal(c, allowed, raw)
	if err != nil {
		return nil, err
	}
	out, err := rpc.CallAgentForAIOps(c.Request.Context(), args.ServerID, model.TaskTypeFsWrite,
		model.FsWriteRequest{
			Path:          args.Path,
			Content:       args.Content,
			Encoding:      args.Encoding,
			Mode:          args.Mode,
			IfMatchSHA256: args.IfMatchSHA256,
			CreateDirs:    args.CreateDirs,
		}, fsCallTimeout)
	if err != nil {
		return nil, err
	}
	var res model.FsWriteResult
	if err := json.Unmarshal(out, &res); err != nil {
		return nil, err
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return res, nil
}

func validateAIFsDeleteProposal(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (fsDeleteArgs, error) {
	var args fsDeleteArgs
	if err := decodeToolArgs(raw, &args); err != nil {
		return fsDeleteArgs{}, err
	}
	if err := checkAIFsDeleteSafety(args); err != nil {
		return fsDeleteArgs{}, err
	}
	if !allowed.allows(args.ServerID) {
		return fsDeleteArgs{}, errMCPPermDenied
	}
	srv, err := requireDashboardServerAccess(c, args.ServerID)
	if err != nil {
		return fsDeleteArgs{}, err
	}
	if err := requireAgentSupportsMCP(srv); err != nil {
		return fsDeleteArgs{}, err
	}
	if err := validateTransferPath(args.Path); err != nil {
		return fsDeleteArgs{}, err
	}
	return args, nil
}

func runAIToolFsDelete(c *gin.Context, allowed aiServerAllowList, raw json.RawMessage) (any, error) {
	args, err := validateAIFsDeleteProposal(c, allowed, raw)
	if err != nil {
		return nil, err
	}
	out, err := rpc.CallAgentForAIOps(c.Request.Context(), args.ServerID, model.TaskTypeFsDelete,
		model.FsDeleteRequest{Path: args.Path, Recursive: args.Recursive}, fsCallTimeout)
	if err != nil {
		return nil, err
	}
	var res model.FsDeleteResult
	if err := json.Unmarshal(out, &res); err != nil {
		return nil, err
	}
	if res.Error != "" {
		return nil, errors.New(res.Error)
	}
	return res, nil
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
