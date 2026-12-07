package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

const (
	defaultAIToolRounds      = 4
	maxAIToolRounds          = 8
	maxAIToolCallsPerRound   = 16
	maxAIParallelToolCalls   = 4
	maxAIContextRows         = 80
	maxAIContextBytes        = 96 << 10
	maxAIContextMessageBytes = 16 << 10
	maxAIUserMessageBytes    = 64 << 10
	maxAIToolArgumentsBytes  = 64 << 10
	maxAIToolCallIDBytes     = 128
	maxAIToolNameBytes       = 64
)

type aiChatRequest struct {
	ModelID        uint64   `json:"model_id" binding:"required"`
	ConversationID uint64   `json:"conversation_id,omitempty"`
	Message        string   `json:"message" binding:"required"`
	ServerIDs      []uint64 `json:"server_ids,omitempty"`
	MaxToolRounds  int      `json:"max_tool_rounds,omitempty"`
	PermissionMode string   `json:"permission_mode,omitempty"`
}

type aiChatToolCallView struct {
	ID               string          `json:"id,omitempty"`
	ApprovalID       uint64          `json:"approval_id,omitempty"`
	Name             string          `json:"name"`
	Arguments        json.RawMessage `json:"arguments"`
	Result           any             `json:"result,omitempty"`
	Error            string          `json:"error,omitempty"`
	Status           string          `json:"status,omitempty"`
	RequiresApproval bool            `json:"requires_approval,omitempty"`
}

type aiChatResponse struct {
	ConversationID   uint64               `json:"conversation_id"`
	Answer           string               `json:"answer"`
	ReasoningContent string               `json:"reasoning_content,omitempty"`
	ToolCalls        []aiChatToolCallView `json:"tool_calls,omitempty"`
	Status           string               `json:"status"`
	PermissionMode   string               `json:"permission_mode"`
}

type aiChatEventSink func(event string, data any)

func emitAIChatEvent(sink aiChatEventSink, event string, data any) {
	if sink != nil {
		sink(event, data)
	}
}

func aiChat(c *gin.Context) (*aiChatResponse, error) {
	return aiChatWithEvents(c, nil)
}

func aiChatWithEvents(c *gin.Context, sink aiChatEventSink) (*aiChatResponse, error) {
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
	if len(req.Message) > maxAIUserMessageBytes {
		return nil, fmt.Errorf("message exceeds %d byte limit", maxAIUserMessageBytes)
	}
	permissionMode, err := normalizeAIPermissionMode(req.PermissionMode)
	if err != nil {
		return nil, err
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
	lease, err := claimAIConversationLease(c, convID)
	if err != nil {
		return nil, err
	}
	defer lease.release()
	unregisterOperation := registerAIConversationOperation(c, lease)
	defer unregisterOperation()
	emitAIChatEvent(sink, "conversation.started", map[string]any{
		"conversation_id": convID,
		"permission_mode": permissionMode,
	})
	if err := ensureAIConversationHasNoPendingApprovals(convID); err != nil {
		return nil, err
	}
	if err := persistAIMessage(convID, "user", req.Message, "", "", nil, nil); err != nil {
		return nil, err
	}

	allowed := newAIServerAllowList(req.ServerIDs)
	return runAIChatLoop(c, convID, aiModel, apiKey, allowed, permissionMode, rounds, lease, sink)
}

func runAIChatLoop(c *gin.Context, convID uint64, aiModel model.AIModel, apiKey string, allowed aiServerAllowList, permissionMode aiPermissionMode, rounds int, lease *aiConversationLease, sink aiChatEventSink) (*aiChatResponse, error) {
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	if err := lease.refresh(); err != nil {
		return nil, err
	}
	messages := []openAIMessage{{
		Role:    "system",
		Content: buildAIOpsSystemPrompt(c, allowed, permissionMode),
	}}
	history, err := loadAIConversationContext(convID)
	if err != nil {
		return nil, err
	}
	messages = append(messages, history...)
	client := newOpenAICompatibleClient(aiModel.BaseURL, apiKey, defaultAIOpsHTTPClient)
	out := &aiChatResponse{
		ConversationID: convID,
		Status:         "running",
		PermissionMode: string(permissionMode),
	}

	for round := 0; round <= rounds; round++ {
		if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
			return nil, errors.New("AI ops is disabled")
		}
		if err := lease.refresh(); err != nil {
			return nil, err
		}
		emitAIChatEvent(sink, "provider.started", map[string]any{"round": round + 1})
		reqPayload := openAIChatRequest{
			Model:      aiModel.Model,
			Messages:   messages,
			Tools:      aiToolDefinitionsForMode(permissionMode),
			ToolChoice: "auto",
		}
		var (
			res *openAIChatResponse
			err error
		)
		if sink != nil {
			res, err = client.chatStream(c.Request.Context(), reqPayload, func(contentDelta, reasoningDelta string) {
				if reasoningDelta != "" {
					emitAIChatEvent(sink, "reasoning.delta", map[string]any{
						"round": round + 1,
						"delta": reasoningDelta,
					})
				}
				if contentDelta != "" {
					emitAIChatEvent(sink, "assistant.delta", map[string]any{
						"round": round + 1,
						"delta": contentDelta,
					})
				}
			})
		} else {
			res, err = client.chat(c.Request.Context(), reqPayload)
		}
		if err != nil {
			return nil, err
		}
		msg := res.Choices[0].Message
		if reasoning := strings.TrimSpace(msg.ReasoningContent); reasoning != "" {
			if out.ReasoningContent != "" {
				out.ReasoningContent += "\n\n"
			}
			out.ReasoningContent += reasoning
		}
		emitAIChatEvent(sink, "provider.completed", map[string]any{
			"round":           round + 1,
			"tool_call_count": len(msg.ToolCalls),
		})
		if len(msg.ToolCalls) == 0 {
			out.Answer = msg.Content
			out.Status = "completed"
			if err := persistAIMessageWithReasoning(convID, "assistant", msg.Content, msg.ReasoningContent, "", "", nil, nil); err != nil {
				return nil, err
			}
			emitAIChatEvent(sink, "assistant.completed", out)
			return out, nil
		}
		if round == rounds {
			out.Answer = "Stopped because the tool-call round limit was reached."
			out.Status = "round_limit"
			if err := persistAIMessageWithReasoning(convID, "assistant", out.Answer, out.ReasoningContent, "", "", nil, nil); err != nil {
				return nil, err
			}
			emitAIChatEvent(sink, "assistant.completed", out)
			return out, nil
		}
		if len(msg.ToolCalls) > maxAIToolCallsPerRound {
			return nil, fmt.Errorf("model returned too many tool calls in one round; maximum is %d", maxAIToolCallsPerRound)
		}
		if err := validateAIModelToolCalls(msg.ToolCalls); err != nil {
			return nil, err
		}
		if permissionMode == aiPermissionConfirm && hasAIWriteToolCall(msg.ToolCalls) {
			approvalResponse, err := buildAIApprovalRequiredResponse(c, convID, out, allowed, msg, rounds)
			if err == nil {
				emitAIChatEvent(sink, "approval.required", approvalResponse)
			}
			return approvalResponse, err
		}
		if err := persistAIAssistantToolMessage(convID, msg); err != nil {
			return nil, err
		}
		messages = append(messages, msg)
		for _, call := range msg.ToolCalls {
			emitAIChatEvent(sink, "tool.started", map[string]any{
				"id":        call.ID,
				"name":      call.Function.Name,
				"arguments": json.RawMessage(call.Function.Arguments),
			})
		}
		executions := executeAIToolCalls(c, allowed, permissionMode, msg.ToolCalls)
		if err := lease.refresh(); err != nil {
			return nil, err
		}
		for _, execution := range executions {
			tc := execution.call
			args := json.RawMessage(tc.Function.Arguments)
			view := aiChatToolCallView{
				ID:        tc.ID,
				Name:      tc.Function.Name,
				Arguments: args,
				Result:    execution.result,
				Status:    "completed",
			}
			var toolContent string
			if execution.err != nil {
				view.Error = redactAISecrets(execution.err.Error())
				view.Status = "failed"
				toolContent = view.Error
			} else {
				raw, _ := json.Marshal(execution.result)
				toolContent = redactAISecrets(string(raw))
			}
			out.ToolCalls = append(out.ToolCalls, view)
			emitAIChatEvent(sink, "tool.completed", view)
			if err := persistAIMessage(convID, "tool", toolContent, tc.Function.Name, tc.ID, args, execution.result); err != nil {
				return nil, err
			}
			messages = append(messages, openAIMessage{Role: "tool", ToolCallID: tc.ID, Content: toolContent})
		}
	}
	return out, nil
}

func validateAIModelToolCalls(calls []openAIToolCall) error {
	seen := make(map[string]struct{}, len(calls))
	for _, call := range calls {
		if strings.TrimSpace(call.ID) == "" {
			return errors.New("model returned a tool call without an id")
		}
		if len(call.ID) > maxAIToolCallIDBytes {
			return fmt.Errorf("model tool call id exceeds %d byte limit", maxAIToolCallIDBytes)
		}
		if _, ok := seen[call.ID]; ok {
			return fmt.Errorf("model returned duplicate tool call id %q", call.ID)
		}
		seen[call.ID] = struct{}{}
		if call.Type != "" && call.Type != "function" {
			return fmt.Errorf("model returned unsupported tool call type %q", call.Type)
		}
		if strings.TrimSpace(call.Function.Name) == "" {
			return errors.New("model returned a tool call without a function name")
		}
		if len(call.Function.Name) > maxAIToolNameBytes {
			return fmt.Errorf("model tool name exceeds %d byte limit", maxAIToolNameBytes)
		}
		if len(call.Function.Arguments) > maxAIToolArgumentsBytes {
			return fmt.Errorf("model tool call arguments exceed %d byte limit", maxAIToolArgumentsBytes)
		}
		if !json.Valid([]byte(call.Function.Arguments)) {
			return fmt.Errorf("model returned invalid JSON arguments for tool %q", call.Function.Name)
		}
	}
	return nil
}

func hasAIWriteToolCall(calls []openAIToolCall) bool {
	for _, call := range calls {
		if isAIWriteToolName(call.Function.Name) {
			return true
		}
	}
	return false
}

func buildAIApprovalRequiredResponse(c *gin.Context, convID uint64, out *aiChatResponse, allowed aiServerAllowList, assistant openAIMessage, rounds int) (*aiChatResponse, error) {
	batchID, err := newAIRandomID()
	if err != nil {
		return nil, err
	}
	serverIDsJSON, err := aiAllowedServerIDsJSON(allowed)
	if err != nil {
		return nil, err
	}
	expiresAt := time.Now().Add(aiToolApprovalTTL)
	resolutions := make([]aiConfirmToolResolution, 0, len(assistant.ToolCalls))
	approvals := make([]model.AIToolApproval, 0, len(assistant.ToolCalls))
	views := make([]aiChatToolCallView, 0, len(assistant.ToolCalls))
	for _, call := range assistant.ToolCalls {
		args := json.RawMessage(call.Function.Arguments)
		view := aiChatToolCallView{
			ID:        call.ID,
			Name:      call.Function.Name,
			Arguments: args,
		}
		if isAIWriteToolName(call.Function.Name) {
			if err := validateAIWriteToolProposal(c, allowed, call.Function.Name, args); err != nil {
				view.Error = err.Error()
				view.Status = "failed"
				resolutions = append(resolutions, aiConfirmToolResolution{call: call, err: err})
			} else {
				view.Status = "approval_required"
				view.RequiresApproval = true
				resolutions = append(resolutions, aiConfirmToolResolution{call: call, pending: true})
				approvals = append(approvals, model.AIToolApproval{
					ConversationID: convID,
					UserID:         getUid(c),
					BatchID:        batchID,
					ToolCallID:     call.ID,
					ToolName:       call.Function.Name,
					ToolArgsJSON:   call.Function.Arguments,
					ServerIDsJSON:  serverIDsJSON,
					PermissionMode: string(aiPermissionConfirm),
					MaxToolRounds:  rounds,
					Status:         model.AIToolApprovalPending,
					ExpiresAt:      expiresAt,
				})
			}
		} else {
			result, err := runAITool(c, allowed, call.Function.Name, args)
			resolutions = append(resolutions, aiConfirmToolResolution{call: call, result: result, err: err})
			view.Result = result
			view.Status = "completed"
			if err != nil {
				view.Error = err.Error()
				view.Status = "failed"
			}
		}
		views = append(views, view)
	}
	approvalIDs, err := persistAIConfirmBatch(convID, assistant, resolutions, approvals)
	if err != nil {
		return nil, err
	}
	for i := range views {
		views[i].ApprovalID = approvalIDs[views[i].ID]
	}
	out.ToolCalls = append(out.ToolCalls, views...)
	if len(approvals) > 0 {
		out.Status = "approval_required"
		out.Answer = fmt.Sprintf("Approval required for %d command(s). Review each proposed tool call and submit its decision to POST /api/v1/ai/approvals/{approval_id}.", len(approvals))
	} else {
		out.Status = "failed"
		out.Answer = "No command was executed because the proposed operation failed validation."
	}
	if explanation := strings.TrimSpace(assistant.Content); explanation != "" {
		out.Answer = explanation + "\n\n" + out.Answer
	}
	return out, nil
}

type aiToolExecution struct {
	call   openAIToolCall
	result any
	err    error
}

func executeAIToolCalls(c *gin.Context, allowed aiServerAllowList, mode aiPermissionMode, calls []openAIToolCall) []aiToolExecution {
	out := make([]aiToolExecution, len(calls))
	sem := make(chan struct{}, maxAIParallelToolCalls)
	var wg sync.WaitGroup
	for i, call := range calls {
		i, call := i, call
		out[i].call = call
		ctx := c.Copy()
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			if mode == aiPermissionObserver && isAIWriteToolName(call.Function.Name) {
				out[i].err = errors.New("observer mode blocks write and execute operations")
				return
			}
			out[i].result, out[i].err = runAITool(ctx, allowed, call.Function.Name, json.RawMessage(call.Function.Arguments))
		}()
	}
	wg.Wait()
	return out
}

func loadAIConversationContext(convID uint64) ([]openAIMessage, error) {
	var rows []model.AIMessage
	if err := singleton.DB.Where("conversation_id = ?", convID).Order("id DESC").Limit(maxAIContextRows).Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}

	// Work from newest to oldest so the budget keeps the most relevant turn,
	// then restore chronological order for the provider.
	selected := make([]model.AIMessage, 0, len(rows))
	used := 0
	for _, row := range rows {
		rowBytes := len(row.Content) + len(row.ReasoningContent) + len(row.ToolCallsJSON)
		if len(selected) > 0 && used+rowBytes > maxAIContextBytes {
			break
		}
		selected = append(selected, row)
		used += min(rowBytes, maxAIContextMessageBytes)
	}
	for left, right := 0, len(selected)-1; left < right; left, right = left+1, right-1 {
		selected[left], selected[right] = selected[right], selected[left]
	}

	out := make([]openAIMessage, 0, len(selected))
	pendingToolCalls := make(map[string]struct{})
	for _, row := range selected {
		content := fitAIContextContent(row.Content)
		switch row.Role {
		case "user":
			if strings.TrimSpace(content) != "" {
				out = append(out, openAIMessage{Role: "user", Content: content})
			}
		case "assistant":
			msg := openAIMessage{Role: "assistant", Content: content}
			if row.ToolCallsJSON != "" {
				// DeepSeek requires reasoning_content to be echoed only while
				// continuing the same tool-call turn.
				msg.ReasoningContent = fitAIContextContent(row.ReasoningContent)
				if err := json.Unmarshal([]byte(row.ToolCallsJSON), &msg.ToolCalls); err != nil {
					continue
				}
				for i := range msg.ToolCalls {
					msg.ToolCalls[i].Function.Name = canonicalAIToolName(msg.ToolCalls[i].Function.Name)
				}
				for _, call := range msg.ToolCalls {
					pendingToolCalls[call.ID] = struct{}{}
				}
			}
			if strings.TrimSpace(msg.Content) != "" || len(msg.ToolCalls) > 0 {
				out = append(out, msg)
			}
		case "tool":
			if _, ok := pendingToolCalls[row.ToolCallID]; !ok {
				// Older versions persisted tool results without the assistant
				// tool-call message. Sending an orphaned role=tool message makes
				// OpenAI-compatible providers reject the whole request.
				continue
			}
			out = append(out, openAIMessage{Role: "tool", ToolCallID: row.ToolCallID, Content: content})
			delete(pendingToolCalls, row.ToolCallID)
		}
	}
	return out, nil
}

func fitAIContextContent(content string) string {
	if len(content) <= maxAIContextMessageBytes {
		return content
	}
	trimmed := strings.ToValidUTF8(content[:maxAIContextMessageBytes], "")
	return trimmed + "\n[truncated from conversation context]"
}

func ensureAIConversation(c *gin.Context, req aiChatRequest, modelID uint64) (uint64, error) {
	if req.ConversationID != 0 {
		var existing model.AIConversation
		if err := singleton.DB.Where("id = ? AND user_id = ? AND model_id = ?", req.ConversationID, getUid(c), modelID).First(&existing).Error; err != nil {
			return 0, errors.New("conversation not found or permission denied")
		}
		return req.ConversationID, nil
	}
	title := req.Message
	if titleRunes := []rune(title); len(titleRunes) > 128 {
		title = string(titleRunes[:128])
	}
	row := model.AIConversation{Common: model.Common{UserID: getUid(c)}, ModelID: modelID, Title: title}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return 0, newGormError("%v", err)
	}
	return row.ID, nil
}

func persistAIMessage(convID uint64, role, content, toolName, toolCallID string, args json.RawMessage, result any) error {
	return persistAIMessageWithReasoning(convID, role, content, "", toolName, toolCallID, args, result)
}

func persistAIMessageWithReasoning(convID uint64, role, content, reasoning, toolName, toolCallID string, args json.RawMessage, result any) error {
	var resultJSON string
	if result != nil {
		raw, _ := json.Marshal(result)
		resultJSON = string(raw)
	}
	row := model.AIMessage{
		ConversationID:   convID,
		Role:             role,
		Content:          content,
		ReasoningContent: reasoning,
		ToolName:         toolName,
		ToolCallID:       toolCallID,
		ToolArgsJSON:     string(args),
		ToolResultJSON:   resultJSON,
	}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return newGormError("%v", err)
	}
	_ = singleton.DB.Model(&model.AIConversation{}).Where("id = ?", convID).Update("updated_at", time.Now()).Error
	return nil
}

func persistAIAssistantToolMessage(convID uint64, msg openAIMessage) error {
	toolCallsJSON, err := json.Marshal(msg.ToolCalls)
	if err != nil {
		return err
	}
	row := model.AIMessage{
		ConversationID:   convID,
		Role:             "assistant",
		Content:          msg.Content,
		ReasoningContent: msg.ReasoningContent,
		ToolCallsJSON:    string(toolCallsJSON),
	}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return newGormError("%v", err)
	}
	_ = singleton.DB.Model(&model.AIConversation{}).Where("id = ?", convID).Update("updated_at", time.Now()).Error
	return nil
}
