package controller

import (
	"errors"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

type aiConversationView struct {
	ID        uint64    `json:"id"`
	ModelID   uint64    `json:"model_id"`
	Title     string    `json:"title,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type aiMessageView struct {
	ID               uint64    `json:"id"`
	ConversationID   uint64    `json:"conversation_id"`
	Role             string    `json:"role"`
	Content          string    `json:"content,omitempty"`
	ReasoningContent string    `json:"reasoning_content,omitempty"`
	ToolName         string    `json:"tool_name,omitempty"`
	ToolCallID       string    `json:"tool_call_id,omitempty"`
	ToolArgsJSON     string    `json:"tool_args_json,omitempty"`
	ToolCallsJSON    string    `json:"tool_calls_json,omitempty"`
	ToolResultJSON   string    `json:"tool_result_json,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
}

func listAIConversations(c *gin.Context) ([]aiConversationView, error) {
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	q := singleton.DB.Where("user_id = ?", getUid(c)).Order("updated_at DESC, id DESC")
	if rawModelID := c.Query("model_id"); rawModelID != "" {
		modelID, err := strconv.ParseUint(rawModelID, 10, 64)
		if err != nil || modelID == 0 {
			return nil, errors.New("invalid model_id")
		}
		q = q.Where("model_id = ?", modelID)
	}
	var rows []model.AIConversation
	if err := q.Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	out := make([]aiConversationView, 0, len(rows))
	for _, row := range rows {
		out = append(out, aiConversationView{
			ID:        row.ID,
			ModelID:   row.ModelID,
			Title:     row.Title,
			CreatedAt: row.CreatedAt,
			UpdatedAt: row.UpdatedAt,
		})
	}
	return out, nil
}

func listAIConversationMessages(c *gin.Context) ([]aiMessageView, error) {
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	convID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || convID == 0 {
		return nil, errors.New("invalid conversation id")
	}
	var conv model.AIConversation
	if err := singleton.DB.Where("id = ? AND user_id = ?", convID, getUid(c)).First(&conv).Error; err != nil {
		return nil, errors.New("conversation not found or permission denied")
	}
	var rows []model.AIMessage
	if err := singleton.DB.Where("conversation_id = ?", convID).Order("id ASC").Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	out := make([]aiMessageView, 0, len(rows))
	for _, row := range rows {
		out = append(out, aiMessageView{
			ID:               row.ID,
			ConversationID:   row.ConversationID,
			Role:             row.Role,
			Content:          row.Content,
			ReasoningContent: row.ReasoningContent,
			ToolName:         row.ToolName,
			ToolCallID:       row.ToolCallID,
			ToolArgsJSON:     row.ToolArgsJSON,
			ToolCallsJSON:    row.ToolCallsJSON,
			ToolResultJSON:   row.ToolResultJSON,
			CreatedAt:        row.CreatedAt,
		})
	}
	return out, nil
}

func aiExec(c *gin.Context) (*model.ExecResult, error) {
	if APITokenFromContext(c) != nil {
		return nil, errors.New("this endpoint is not accessible by api token")
	}
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	var args execArgs
	if err := c.ShouldBindJSON(&args); err != nil {
		return nil, err
	}
	if args.TimeoutSeconds > mcpExecMaxTimeoutSec {
		return nil, errMCPInvalidArgs("timeout_seconds out of range; must be 1..300")
	}
	if args.Cmd == "" {
		return nil, errMCPInvalidArgs("cmd required")
	}
	if err := checkAIExecSafety(args); err != nil {
		return nil, err
	}
	srv, err := requireDashboardServerAccess(c, args.ServerID)
	if err != nil {
		return nil, err
	}
	if err := requireAgentSupportsMCP(srv); err != nil {
		return nil, err
	}
	return runAIOpsServerExecRequest(c, args.ServerID, model.ExecRequest{
		Cmd:            args.Cmd,
		Args:           args.Args,
		Cwd:            args.Cwd,
		Env:            args.Env,
		TimeoutSeconds: args.TimeoutSeconds,
		Stdin:          args.Stdin,
		MaxOutputBytes: args.MaxOutputBytes,
	}, args.TimeoutSeconds)
}
