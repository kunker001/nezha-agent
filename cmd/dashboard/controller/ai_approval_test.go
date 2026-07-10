package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func aiApprovalDecisionCtx(t *testing.T, uid, approvalID uint64, body any) *gin.Context {
	t.Helper()
	c := aiChatCtx(t, uid, body)
	c.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(approvalID, 10)}}
	c.Request.URL.Path = "/api/v1/ai/approvals/" + strconv.FormatUint(approvalID, 10)
	return c
}

func TestAIApprovalDenyPersistsResultAndContinuesConversation(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	var requests atomic.Int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestNumber := requests.Add(1)
		if requestNumber == 1 {
			_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
				Role:    "assistant",
				Content: "I will check the service status.",
				ToolCalls: []openAIToolCall{{
					ID: "call-deny", Type: "function",
					Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"systemctl","args":["is-active","nginx"]}`},
				}},
			}}}})
			return
		}
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant", Content: "The command was not run because approval was denied.",
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)

	chat, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "check nginx"}))
	require.NoError(t, err)
	require.Equal(t, "approval_required", chat.Status)
	require.Len(t, chat.ToolCalls, 1)
	require.NotZero(t, chat.ToolCalls[0].ApprovalID)

	decision, err := decideAIToolApproval(aiApprovalDecisionCtx(t, 100, chat.ToolCalls[0].ApprovalID, map[string]any{
		"approved": false,
		"reason":   "maintenance freeze",
	}))
	require.NoError(t, err)
	require.Equal(t, model.AIToolApprovalDenied, decision.Approval.Status)
	require.Equal(t, "maintenance freeze", decision.Approval.DecisionReason)
	require.NotNil(t, decision.Continuation)
	require.Equal(t, "completed", decision.Continuation.Status)
	require.Contains(t, decision.Continuation.Answer, "approval was denied")
	require.Equal(t, int32(2), requests.Load())

	var toolRow model.AIMessage
	require.NoError(t, singleton.DB.Where("conversation_id = ? AND tool_call_id = ?", chat.ConversationID, "call-deny").First(&toolRow).Error)
	require.Contains(t, toolRow.Content, `"denied":true`)

	_, err = decideAIToolApproval(aiApprovalDecisionCtx(t, 100, chat.ToolCalls[0].ApprovalID, map[string]any{"approved": false}))
	require.Error(t, err)
	require.Contains(t, err.Error(), "already denied")
}

func TestAIApprovalApproveUsesFrozenArgumentsAndContinues(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	var requests atomic.Int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if requests.Add(1) == 1 {
			_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
				Role: "assistant",
				ToolCalls: []openAIToolCall{{
					ID: "call-approve", Type: "function",
					Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo","args":["frozen"]}`},
				}},
			}}}})
			return
		}
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "Command completed."}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	chat, err := aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id": modelID, "message": "echo", "server_ids": []uint64{7},
	}))
	require.NoError(t, err)

	runnerCalls := 0
	runner := func(c *gin.Context, allowed aiServerAllowList, name string, raw json.RawMessage) (any, error) {
		runnerCalls++
		require.Equal(t, "server.exec", name)
		require.True(t, allowed.allows(7))
		require.False(t, allowed.allows(8))
		var args execArgs
		require.NoError(t, json.Unmarshal(raw, &args))
		require.Equal(t, "echo", args.Cmd)
		require.Equal(t, []string{"frozen"}, args.Args)
		return model.ExecResult{ExitCode: 0, Stdout: "frozen\n"}, nil
	}
	decision, err := decideAIToolApprovalWithRunner(
		aiApprovalDecisionCtx(t, 100, chat.ToolCalls[0].ApprovalID, map[string]any{"approved": true}),
		runner,
	)
	require.NoError(t, err)
	require.Equal(t, 1, runnerCalls)
	require.Equal(t, model.AIToolApprovalSucceeded, decision.Approval.Status)
	require.NotNil(t, decision.Continuation)
	require.Equal(t, "Command completed.", decision.Continuation.Answer)
	require.Contains(t, string(decision.Approval.Result), "frozen")
}

func TestAIApprovalOwnershipAndPendingConversationGate(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant",
			ToolCalls: []openAIToolCall{{
				ID: "call-owner", Type: "function",
				Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo"}`},
			}},
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	chat, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "echo"}))
	require.NoError(t, err)

	_, err = decideAIToolApproval(aiApprovalDecisionCtx(t, 200, chat.ToolCalls[0].ApprovalID, map[string]any{"approved": false}))
	require.Error(t, err)
	require.Contains(t, err.Error(), "permission denied")

	_, err = aiChat(aiChatCtx(t, 100, map[string]any{
		"model_id": modelID, "conversation_id": chat.ConversationID, "message": "continue",
	}))
	require.Error(t, err)
	require.Contains(t, err.Error(), "pending tool approvals")
}

func TestAIApprovalBatchContinuesOnlyAfterEveryDecision(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	var requests atomic.Int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if requests.Add(1) == 1 {
			_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
				Role: "assistant",
				ToolCalls: []openAIToolCall{
					{ID: "call-a", Type: "function", Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo","args":["a"]}`}},
					{ID: "call-b", Type: "function", Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo","args":["b"]}`}},
				},
			}}}})
			return
		}
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{Role: "assistant", Content: "Both decisions recorded."}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	chat, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "run two"}))
	require.NoError(t, err)
	require.Len(t, chat.ToolCalls, 2)
	require.NotEqual(t, chat.ToolCalls[0].ApprovalID, chat.ToolCalls[1].ApprovalID)

	first, err := decideAIToolApproval(aiApprovalDecisionCtx(t, 100, chat.ToolCalls[0].ApprovalID, map[string]any{"approved": false}))
	require.NoError(t, err)
	require.Nil(t, first.Continuation)
	require.Equal(t, int32(1), requests.Load())

	second, err := decideAIToolApproval(aiApprovalDecisionCtx(t, 100, chat.ToolCalls[1].ApprovalID, map[string]any{"approved": false}))
	require.NoError(t, err)
	require.NotNil(t, second.Continuation)
	require.Equal(t, "Both decisions recorded.", second.Continuation.Answer)
	require.Equal(t, int32(2), requests.Load())
}

func TestAIApprovalConcurrentDecisionExecutesAtMostOnce(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant",
			ToolCalls: []openAIToolCall{{
				ID: "call-once", Type: "function",
				Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo"}`},
			}},
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	chat, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "once"}))
	require.NoError(t, err)

	started := make(chan struct{})
	release := make(chan struct{})
	var runnerCalls atomic.Int32
	runner := func(c *gin.Context, allowed aiServerAllowList, name string, raw json.RawMessage) (any, error) {
		runnerCalls.Add(1)
		close(started)
		<-release
		return model.ExecResult{ExitCode: 0}, nil
	}
	type decisionResult struct {
		response *aiToolApprovalDecisionResponse
		err      error
	}
	firstCtx := aiApprovalDecisionCtx(t, 100, chat.ToolCalls[0].ApprovalID, map[string]any{"approved": true})
	secondCtx := aiApprovalDecisionCtx(t, 100, chat.ToolCalls[0].ApprovalID, map[string]any{"approved": true})
	firstDone := make(chan decisionResult, 1)
	go func() {
		response, err := decideAIToolApprovalWithRunner(firstCtx, runner)
		firstDone <- decisionResult{response: response, err: err}
	}()
	<-started

	_, secondErr := decideAIToolApprovalWithRunner(secondCtx, runner)
	require.Error(t, secondErr)
	require.Contains(t, secondErr.Error(), "already executing")
	close(release)
	first := <-firstDone
	require.NoError(t, first.err)
	require.NotNil(t, first.response)
	require.Equal(t, int32(1), runnerCalls.Load())
}

func TestAIApprovalExpiryResolvesToolCall(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(openAIChatResponse{Choices: []openAIChoice{{Message: openAIMessage{
			Role: "assistant",
			ToolCalls: []openAIToolCall{{
				ID: "call-expire", Type: "function",
				Function: openAIToolCallFunc{Name: "server.exec", Arguments: `{"server_id":7,"cmd":"echo"}`},
			}},
		}}}})
	}))
	defer ts.Close()
	modelID := createEncryptedAIModelForTest(t, ts.URL, true)
	chat, err := aiChat(aiChatCtx(t, 100, map[string]any{"model_id": modelID, "message": "echo"}))
	require.NoError(t, err)
	require.NoError(t, singleton.DB.Model(&model.AIToolApproval{}).
		Where("id = ?", chat.ToolCalls[0].ApprovalID).
		Update("expires_at", time.Now().Add(-time.Minute)).Error)

	c := aiChatCtx(t, 100, nil)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/ai/conversations/1/approvals", nil)
	c.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(chat.ConversationID, 10)}}
	rows, err := listAIToolApprovals(c)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Equal(t, model.AIToolApprovalExpired, rows[0].Status)
	require.NoError(t, ensureAIConversationHasNoPendingApprovals(chat.ConversationID))

	var toolCount int64
	require.NoError(t, singleton.DB.Model(&model.AIMessage{}).
		Where("conversation_id = ? AND tool_call_id = ?", chat.ConversationID, "call-expire").
		Count(&toolCount).Error)
	require.Equal(t, int64(1), toolCount)
}

func TestAIApprovalRecoversStaleExecutingDecision(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	conv := model.AIConversation{Common: model.Common{UserID: 100}, ModelID: 1, Title: "stale"}
	require.NoError(t, singleton.DB.Create(&conv).Error)
	row := model.AIToolApproval{
		ConversationID: conv.ID,
		UserID:         100,
		BatchID:        "batch-stale",
		ToolCallID:     "call-stale",
		ToolName:       "server.exec",
		ToolArgsJSON:   `{"server_id":7,"cmd":"echo"}`,
		ServerIDsJSON:  "null",
		PermissionMode: "confirm",
		MaxToolRounds:  4,
		Status:         model.AIToolApprovalExecuting,
		ExpiresAt:      time.Now().Add(time.Minute),
	}
	require.NoError(t, singleton.DB.Create(&row).Error)
	require.NoError(t, singleton.DB.Model(&row).Updates(map[string]any{
		"updated_at": time.Now().Add(-aiToolExecutionStaleAfter - time.Minute),
	}).Error)

	require.NoError(t, ensureAIConversationHasNoPendingApprovals(conv.ID))
	require.NoError(t, singleton.DB.First(&row, row.ID).Error)
	require.Equal(t, model.AIToolApprovalFailed, row.Status)
	require.Contains(t, row.Error, "recovery window")

	var toolCount int64
	require.NoError(t, singleton.DB.Model(&model.AIMessage{}).
		Where("conversation_id = ? AND tool_call_id = ?", conv.ID, "call-stale").
		Count(&toolCount).Error)
	require.Equal(t, int64(1), toolCount)
}

func TestAIApprovalScopeRoundTripAndContinuationClaim(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	raw, err := aiAllowedServerIDsJSON(nil)
	require.NoError(t, err)
	require.Equal(t, "null", raw)
	all, err := aiServerAllowListFromJSON(raw)
	require.NoError(t, err)
	require.Nil(t, all)

	raw, err = aiAllowedServerIDsJSON(make(aiServerAllowList))
	require.NoError(t, err)
	none, err := aiServerAllowListFromJSON(raw)
	require.NoError(t, err)
	require.NotNil(t, none)
	require.False(t, none.allows(7))

	rows := []model.AIToolApproval{
		{ConversationID: 1, UserID: 100, BatchID: "batch-claim", ToolCallID: "a", ToolName: "server.exec", ToolArgsJSON: `{}`, ServerIDsJSON: "null", PermissionMode: "confirm", MaxToolRounds: 4, Status: model.AIToolApprovalDenied, ExpiresAt: time.Now().Add(time.Minute)},
		{ConversationID: 1, UserID: 100, BatchID: "batch-claim", ToolCallID: "b", ToolName: "server.exec", ToolArgsJSON: `{}`, ServerIDsJSON: "null", PermissionMode: "confirm", MaxToolRounds: 4, Status: model.AIToolApprovalDenied, ExpiresAt: time.Now().Add(time.Minute)},
	}
	require.NoError(t, singleton.DB.Create(&rows).Error)
	claimed, err := claimAIApprovalContinuation("batch-claim", 1, 100)
	require.NoError(t, err)
	require.True(t, claimed)
	claimed, err = claimAIApprovalContinuation("batch-claim", 1, 100)
	require.NoError(t, err)
	require.False(t, claimed)
}
