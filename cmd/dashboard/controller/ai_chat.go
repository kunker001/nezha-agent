package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

const (
	defaultAIToolRounds = 4
	maxAIToolRounds     = 8
)

type aiChatRequest struct {
	ModelID        uint64   `json:"model_id" binding:"required"`
	ConversationID uint64   `json:"conversation_id,omitempty"`
	Message        string   `json:"message" binding:"required"`
	ServerIDs      []uint64 `json:"server_ids,omitempty"`
	MaxToolRounds  int      `json:"max_tool_rounds,omitempty"`
}

type aiChatToolCallView struct {
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments"`
	Result    any             `json:"result,omitempty"`
	Error     string          `json:"error,omitempty"`
}

type aiChatResponse struct {
	ConversationID uint64               `json:"conversation_id"`
	Answer         string               `json:"answer"`
	ToolCalls      []aiChatToolCallView `json:"tool_calls,omitempty"`
}

func aiChat(c *gin.Context) (*aiChatResponse, error) {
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
	if err := persistAIMessage(convID, "user", req.Message, "", "", nil, nil); err != nil {
		return nil, err
	}

	messages := []openAIMessage{
		{Role: "system", Content: "You are Nezha AI Ops. Use tools before claiming server facts or command results. Keep commands non-interactive and bounded."},
	}
	history, err := loadAIConversationContext(convID)
	if err != nil {
		return nil, err
	}
	messages = append(messages, history...)
	messages = append(messages, openAIMessage{Role: "user", Content: req.Message})
	client := newOpenAICompatibleClient(aiModel.BaseURL, apiKey, http.DefaultClient)
	allowed := newAIServerAllowList(req.ServerIDs)
	out := &aiChatResponse{ConversationID: convID}

	for round := 0; round <= rounds; round++ {
		res, err := client.chat(c.Request.Context(), openAIChatRequest{
			Model:      aiModel.Model,
			Messages:   messages,
			Tools:      aiToolDefinitions(),
			ToolChoice: "auto",
		})
		if err != nil {
			return nil, err
		}
		msg := res.Choices[0].Message
		if len(msg.ToolCalls) == 0 {
			out.Answer = msg.Content
			if err := persistAIMessage(convID, "assistant", msg.Content, "", "", nil, nil); err != nil {
				return nil, err
			}
			return out, nil
		}
		if round == rounds {
			out.Answer = "Stopped because the tool-call round limit was reached."
			if err := persistAIMessage(convID, "assistant", out.Answer, "", "", nil, nil); err != nil {
				return nil, err
			}
			return out, nil
		}
		messages = append(messages, msg)
		for _, tc := range msg.ToolCalls {
			args := json.RawMessage(tc.Function.Arguments)
			result, runErr := runAITool(c, allowed, tc.Function.Name, args)
			view := aiChatToolCallView{Name: tc.Function.Name, Arguments: args, Result: result}
			var toolContent string
			if runErr != nil {
				view.Error = runErr.Error()
				toolContent = runErr.Error()
			} else {
				raw, _ := json.Marshal(result)
				toolContent = string(raw)
			}
			out.ToolCalls = append(out.ToolCalls, view)
			if err := persistAIMessage(convID, "tool", toolContent, tc.Function.Name, tc.ID, args, result); err != nil {
				return nil, err
			}
			messages = append(messages, openAIMessage{Role: "tool", ToolCallID: tc.ID, Content: toolContent})
		}
	}
	return out, nil
}

func loadAIConversationContext(convID uint64) ([]openAIMessage, error) {
	var rows []model.AIMessage
	if err := singleton.DB.Where("conversation_id = ? AND role IN ?", convID, []string{"user", "assistant"}).Order("id ASC").Limit(40).Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	out := make([]openAIMessage, 0, len(rows))
	for _, row := range rows {
		if strings.TrimSpace(row.Content) == "" {
			continue
		}
		out = append(out, openAIMessage{Role: row.Role, Content: row.Content})
	}
	return out, nil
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
	if len(title) > 128 {
		title = title[:128]
	}
	row := model.AIConversation{Common: model.Common{UserID: getUid(c)}, ModelID: modelID, Title: title}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return 0, newGormError("%v", err)
	}
	return row.ID, nil
}

func persistAIMessage(convID uint64, role, content, toolName, toolCallID string, args json.RawMessage, result any) error {
	var resultJSON string
	if result != nil {
		raw, _ := json.Marshal(result)
		resultJSON = string(raw)
	}
	row := model.AIMessage{
		ConversationID: convID,
		Role:           role,
		Content:        content,
		ToolName:       toolName,
		ToolCallID:     toolCallID,
		ToolArgsJSON:   string(args),
		ToolResultJSON: resultJSON,
	}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return newGormError("%v", err)
	}
	_ = singleton.DB.Model(&model.AIConversation{}).Where("id = ?", convID).Update("updated_at", time.Now()).Error
	return nil
}
