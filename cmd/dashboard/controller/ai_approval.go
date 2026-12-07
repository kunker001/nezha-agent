package controller

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

const (
	aiToolApprovalTTL         = 10 * time.Minute
	aiToolExecutionStaleAfter = 6 * time.Minute
)

type aiToolApprovalView struct {
	ID             uint64          `json:"id"`
	ConversationID uint64          `json:"conversation_id"`
	BatchID        string          `json:"batch_id"`
	ToolCallID     string          `json:"tool_call_id"`
	ToolName       string          `json:"tool_name"`
	Arguments      json.RawMessage `json:"arguments"`
	Status         string          `json:"status"`
	DecisionReason string          `json:"decision_reason,omitempty"`
	Result         json.RawMessage `json:"result,omitempty"`
	Error          string          `json:"error,omitempty"`
	ExpiresAt      time.Time       `json:"expires_at"`
	CreatedAt      time.Time       `json:"created_at"`
	UpdatedAt      time.Time       `json:"updated_at"`
}

type aiToolApprovalDecisionRequest struct {
	Approved *bool  `json:"approved" binding:"required"`
	Reason   string `json:"reason,omitempty"`
}

type aiToolApprovalDecisionResponse struct {
	Approval          aiToolApprovalView `json:"approval"`
	Continuation      *aiChatResponse    `json:"continuation,omitempty"`
	ContinuationError string             `json:"continuation_error,omitempty"`
}

func newAIRandomID() (string, error) {
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return hex.EncodeToString(raw), nil
}

func aiAllowedServerIDsJSON(allowed aiServerAllowList) (string, error) {
	if allowed == nil {
		return "null", nil
	}
	ids := make([]uint64, 0, len(allowed))
	for id := range allowed {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	raw, err := json.Marshal(ids)
	return string(raw), err
}

func aiServerAllowListFromJSON(raw string) (aiServerAllowList, error) {
	if strings.TrimSpace(raw) == "null" {
		return nil, nil
	}
	var ids []uint64
	if err := json.Unmarshal([]byte(raw), &ids); err != nil {
		return nil, errors.New("stored approval server scope is invalid")
	}
	if len(ids) == 0 {
		return make(aiServerAllowList), nil
	}
	return newAIServerAllowList(ids), nil
}

type aiConfirmToolResolution struct {
	call    openAIToolCall
	result  any
	err     error
	pending bool
}

func persistAIConfirmBatch(convID uint64, assistant openAIMessage, resolutions []aiConfirmToolResolution, approvals []model.AIToolApproval) (map[string]uint64, error) {
	toolCallsJSON, err := json.Marshal(assistant.ToolCalls)
	if err != nil {
		return nil, err
	}
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&model.AIMessage{
			ConversationID:   convID,
			Role:             "assistant",
			Content:          assistant.Content,
			ReasoningContent: assistant.ReasoningContent,
			ToolCallsJSON:    string(toolCallsJSON),
		}).Error; err != nil {
			return err
		}
		for _, resolution := range resolutions {
			if resolution.pending {
				continue
			}
			content, resultJSON := aiResolvedToolContent(resolution.result, resolution.err)
			if err := tx.Create(&model.AIMessage{
				ConversationID: convID,
				Role:           "tool",
				Content:        content,
				ToolName:       resolution.call.Function.Name,
				ToolCallID:     resolution.call.ID,
				ToolArgsJSON:   resolution.call.Function.Arguments,
				ToolResultJSON: resultJSON,
			}).Error; err != nil {
				return err
			}
		}
		for i := range approvals {
			if err := tx.Create(&approvals[i]).Error; err != nil {
				return err
			}
		}
		return tx.Model(&model.AIConversation{}).Where("id = ?", convID).Update("updated_at", time.Now()).Error
	}); err != nil {
		return nil, newGormError("%v", err)
	}
	ids := make(map[string]uint64, len(approvals))
	for _, approval := range approvals {
		ids[approval.ToolCallID] = approval.ID
	}
	return ids, nil
}

func aiResolvedToolContent(result any, runErr error) (string, string) {
	if runErr != nil {
		raw, _ := json.Marshal(map[string]any{"error": runErr.Error()})
		return string(raw), string(raw)
	}
	raw, _ := json.Marshal(result)
	return string(raw), string(raw)
}

func aiToolApprovalToView(row model.AIToolApproval, includeResult bool) aiToolApprovalView {
	view := aiToolApprovalView{
		ID:             row.ID,
		ConversationID: row.ConversationID,
		BatchID:        row.BatchID,
		ToolCallID:     row.ToolCallID,
		ToolName:       row.ToolName,
		Arguments:      json.RawMessage(row.ToolArgsJSON),
		Status:         row.Status,
		DecisionReason: row.DecisionReason,
		Error:          row.Error,
		ExpiresAt:      row.ExpiresAt,
		CreatedAt:      row.CreatedAt,
		UpdatedAt:      row.UpdatedAt,
	}
	if includeResult && row.ResultJSON != "" {
		view.Result = json.RawMessage(row.ResultJSON)
	}
	return view
}

func ensureAIConversationHasNoPendingApprovals(convID uint64) error {
	if err := expireAIToolApprovals(convID); err != nil {
		return err
	}
	var count int64
	if err := singleton.DB.Model(&model.AIToolApproval{}).
		Where("conversation_id = ? AND status IN ?", convID, []string{model.AIToolApprovalPending, model.AIToolApprovalExecuting}).
		Count(&count).Error; err != nil {
		return newGormError("%v", err)
	}
	if count > 0 {
		return errors.New("conversation has pending tool approvals; resolve them before sending another message")
	}
	return nil
}

func expireAIToolApprovals(convID uint64) error {
	var rows []model.AIToolApproval
	if err := singleton.DB.Where(
		"conversation_id = ? AND status = ? AND expires_at <= ?",
		convID, model.AIToolApprovalPending, time.Now(),
	).Find(&rows).Error; err != nil {
		return newGormError("%v", err)
	}
	for _, row := range rows {
		row := row
		err := singleton.DB.Transaction(func(tx *gorm.DB) error {
			res := tx.Model(&model.AIToolApproval{}).
				Where("id = ? AND status = ?", row.ID, model.AIToolApprovalPending).
				Updates(map[string]any{
					"status":          model.AIToolApprovalExpired,
					"error":           "approval expired before a decision was made",
					"decision_reason": "approval expired",
				})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return nil
			}
			content := `{"expired":true,"error":"approval expired before a decision was made"}`
			if err := tx.Create(&model.AIMessage{
				ConversationID: row.ConversationID,
				Role:           "tool",
				Content:        content,
				ToolName:       row.ToolName,
				ToolCallID:     row.ToolCallID,
				ToolArgsJSON:   row.ToolArgsJSON,
				ToolResultJSON: content,
			}).Error; err != nil {
				return err
			}
			return tx.Model(&model.AIConversation{}).Where("id = ?", row.ConversationID).Update("updated_at", time.Now()).Error
		})
		if err != nil {
			return newGormError("%v", err)
		}
	}
	return recoverStaleAIToolApprovals(convID)
}

func recoverStaleAIToolApprovals(convID uint64) error {
	var rows []model.AIToolApproval
	if err := singleton.DB.Where(
		"conversation_id = ? AND status = ? AND updated_at <= ?",
		convID, model.AIToolApprovalExecuting, time.Now().Add(-aiToolExecutionStaleAfter),
	).Find(&rows).Error; err != nil {
		return newGormError("%v", err)
	}
	for _, row := range rows {
		row := row
		if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
			message := "approval execution was interrupted or exceeded the recovery window"
			res := tx.Model(&model.AIToolApproval{}).
				Where("id = ? AND status = ?", row.ID, model.AIToolApprovalExecuting).
				Updates(map[string]any{
					"status":          model.AIToolApprovalFailed,
					"error":           message,
					"decision_reason": "stale execution recovered",
					"result_json":     `{"error":"approval execution was interrupted or exceeded the recovery window"}`,
				})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected == 0 {
				return nil
			}
			content := `{"error":"approval execution was interrupted or exceeded the recovery window"}`
			if err := tx.Create(&model.AIMessage{
				ConversationID: row.ConversationID,
				Role:           "tool",
				Content:        content,
				ToolName:       row.ToolName,
				ToolCallID:     row.ToolCallID,
				ToolArgsJSON:   row.ToolArgsJSON,
				ToolResultJSON: content,
			}).Error; err != nil {
				return err
			}
			return tx.Model(&model.AIConversation{}).Where("id = ?", row.ConversationID).Update("updated_at", time.Now()).Error
		}); err != nil {
			return newGormError("%v", err)
		}
	}
	return nil
}

func listAIToolApprovals(c *gin.Context) ([]aiToolApprovalView, error) {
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
	if err := expireAIToolApprovals(convID); err != nil {
		return nil, err
	}
	query := singleton.DB.Where("conversation_id = ? AND user_id = ?", convID, getUid(c))
	if status := strings.TrimSpace(c.Query("status")); status != "" {
		if !validAIToolApprovalStatus(status) {
			return nil, errors.New("invalid approval status")
		}
		query = query.Where("status = ?", status)
	}
	var rows []model.AIToolApproval
	if err := query.Order("id DESC").Limit(50).Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	out := make([]aiToolApprovalView, 0, len(rows))
	for _, row := range rows {
		out = append(out, aiToolApprovalToView(row, false))
	}
	return out, nil
}

func validAIToolApprovalStatus(status string) bool {
	switch status {
	case model.AIToolApprovalPending, model.AIToolApprovalExecuting, model.AIToolApprovalSucceeded,
		model.AIToolApprovalFailed, model.AIToolApprovalDenied, model.AIToolApprovalExpired:
		return true
	default:
		return false
	}
}

func decideAIToolApproval(c *gin.Context) (*aiToolApprovalDecisionResponse, error) {
	return decideAIToolApprovalWithRunner(c, runAITool)
}

func decideAIToolApprovalWithRunner(c *gin.Context, runner func(*gin.Context, aiServerAllowList, string, json.RawMessage) (any, error)) (*aiToolApprovalDecisionResponse, error) {
	if APITokenFromContext(c) != nil {
		return nil, errors.New("this endpoint is not accessible by api token")
	}
	if singleton.Conf != nil && !singleton.Conf.AIOpsEnabled() {
		return nil, errors.New("AI ops is disabled")
	}
	approvalID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || approvalID == 0 {
		return nil, errors.New("invalid approval id")
	}
	var req aiToolApprovalDecisionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		return nil, err
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if len(req.Reason) > 512 {
		return nil, errors.New("reason exceeds 512 byte limit")
	}

	var approval model.AIToolApproval
	if err := singleton.DB.Where("id = ? AND user_id = ?", approvalID, getUid(c)).First(&approval).Error; err != nil {
		return nil, errors.New("approval not found or permission denied")
	}
	if err := expireAIToolApprovals(approval.ConversationID); err != nil {
		return nil, err
	}
	if err := singleton.DB.Where("id = ? AND user_id = ?", approvalID, getUid(c)).First(&approval).Error; err != nil {
		return nil, errors.New("approval not found or permission denied")
	}
	if approval.Status != model.AIToolApprovalPending {
		return nil, fmt.Errorf("approval is already %s", approval.Status)
	}
	lease, err := claimAIConversationLease(c, approval.ConversationID)
	if err != nil {
		return nil, err
	}
	defer lease.release()
	unregisterOperation := registerAIConversationOperation(c, lease)
	defer unregisterOperation()

	claim := singleton.DB.Model(&model.AIToolApproval{}).
		Where("id = ? AND user_id = ? AND status = ? AND expires_at > ?", approval.ID, getUid(c), model.AIToolApprovalPending, time.Now()).
		Updates(map[string]any{"status": model.AIToolApprovalExecuting, "decision_reason": req.Reason})
	if claim.Error != nil {
		return nil, newGormError("%v", claim.Error)
	}
	if claim.RowsAffected != 1 {
		return nil, errors.New("approval is no longer pending")
	}

	status := model.AIToolApprovalDenied
	var result any = map[string]any{"denied": true}
	var runErr error
	if *req.Approved {
		allowed, err := aiServerAllowListFromJSON(approval.ServerIDsJSON)
		if err != nil {
			runErr = err
		} else if !isAIWriteToolName(approval.ToolName) {
			runErr = fmt.Errorf("unsupported approval tool: %s", approval.ToolName)
		} else {
			result, runErr = runner(c, allowed, approval.ToolName, json.RawMessage(approval.ToolArgsJSON))
		}
		if runErr != nil {
			status = model.AIToolApprovalFailed
		} else {
			status = model.AIToolApprovalSucceeded
		}
	} else if req.Reason == "" {
		req.Reason = "user denied tool execution"
	}

	toolContent, resultJSON := aiToolDecisionContent(status, result, runErr, req.Reason)
	if err := finalizeAIToolApproval(approval, status, req.Reason, toolContent, resultJSON, runErr); err != nil {
		return nil, err
	}
	if err := singleton.DB.First(&approval, approval.ID).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	response := &aiToolApprovalDecisionResponse{Approval: aiToolApprovalToView(approval, true)}

	if err := expireAIToolApprovals(approval.ConversationID); err != nil {
		response.ContinuationError = err.Error()
		return response, nil
	}
	var unresolved int64
	if err := singleton.DB.Model(&model.AIToolApproval{}).
		Where("batch_id = ? AND conversation_id = ? AND user_id = ? AND status IN ?", approval.BatchID, approval.ConversationID, approval.UserID, []string{model.AIToolApprovalPending, model.AIToolApprovalExecuting}).
		Count(&unresolved).Error; err != nil {
		response.ContinuationError = newGormError("%v", err).Error()
		return response, nil
	}
	if unresolved == 0 {
		claimed, err := claimAIApprovalContinuation(approval.BatchID, approval.ConversationID, approval.UserID)
		if err != nil {
			response.ContinuationError = err.Error()
		} else if claimed {
			continuation, err := continueAfterAIToolApproval(c, approval, lease)
			if err != nil {
				response.ContinuationError = err.Error()
			} else {
				response.Continuation = continuation
			}
		}
	}
	return response, nil
}

func claimAIApprovalContinuation(batchID string, convID, userID uint64) (bool, error) {
	res := singleton.DB.Model(&model.AIToolApproval{}).
		Where("batch_id = ? AND conversation_id = ? AND user_id = ? AND continuation_claimed = ?", batchID, convID, userID, false).
		Update("continuation_claimed", true)
	if res.Error != nil {
		return false, newGormError("%v", res.Error)
	}
	return res.RowsAffected > 0, nil
}

func aiToolDecisionContent(status string, result any, runErr error, reason string) (string, string) {
	if runErr != nil {
		raw, _ := json.Marshal(map[string]any{"error": runErr.Error()})
		return string(raw), string(raw)
	}
	if status == model.AIToolApprovalDenied {
		raw, _ := json.Marshal(map[string]any{"denied": true, "reason": reason})
		return string(raw), string(raw)
	}
	raw, _ := json.Marshal(result)
	return string(raw), string(raw)
}

func finalizeAIToolApproval(approval model.AIToolApproval, status, reason, toolContent, resultJSON string, runErr error) error {
	errText := ""
	if runErr != nil {
		errText = runErr.Error()
	}
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&model.AIMessage{
			ConversationID: approval.ConversationID,
			Role:           "tool",
			Content:        toolContent,
			ToolName:       approval.ToolName,
			ToolCallID:     approval.ToolCallID,
			ToolArgsJSON:   approval.ToolArgsJSON,
			ToolResultJSON: resultJSON,
		}).Error; err != nil {
			return err
		}
		res := tx.Model(&model.AIToolApproval{}).
			Where("id = ? AND status = ?", approval.ID, model.AIToolApprovalExecuting).
			Updates(map[string]any{
				"status":          status,
				"decision_reason": reason,
				"result_json":     resultJSON,
				"error":           errText,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return errors.New("approval state changed while finalizing")
		}
		return tx.Model(&model.AIConversation{}).Where("id = ?", approval.ConversationID).Update("updated_at", time.Now()).Error
	}); err != nil {
		return newGormError("%v", err)
	}
	return nil
}

func continueAfterAIToolApproval(c *gin.Context, approval model.AIToolApproval, lease *aiConversationLease) (*aiChatResponse, error) {
	var conv model.AIConversation
	if err := singleton.DB.Where("id = ? AND user_id = ?", approval.ConversationID, getUid(c)).First(&conv).Error; err != nil {
		return nil, errors.New("conversation not found or permission denied")
	}
	var aiModel model.AIModel
	if err := singleton.DB.Where("id = ? AND enabled = ?", conv.ModelID, true).First(&aiModel).Error; err != nil {
		return nil, errors.New("model not found or disabled")
	}
	apiKey, err := decryptAIAPIKey(singleton.Conf.JWTSecretKey, aiModel.APIKeyCiphertext)
	if err != nil {
		return nil, errors.New("failed to decrypt model api key")
	}
	allowed, err := aiServerAllowListFromJSON(approval.ServerIDsJSON)
	if err != nil {
		return nil, err
	}
	permissionMode, err := normalizeAIPermissionMode(approval.PermissionMode)
	if err != nil {
		return nil, err
	}
	rounds := approval.MaxToolRounds
	if rounds < 1 || rounds > maxAIToolRounds {
		rounds = defaultAIToolRounds
	}
	return runAIChatLoop(c, conv.ID, aiModel, apiKey, allowed, permissionMode, rounds, lease, nil)
}
