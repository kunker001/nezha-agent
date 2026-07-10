package controller

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

type aiActiveOperation struct {
	userID     uint64
	leaseToken string
	startedAt  time.Time
	cancel     context.CancelFunc
}

var aiOperations = struct {
	sync.Mutex
	byConversation map[uint64]aiActiveOperation
}{byConversation: make(map[uint64]aiActiveOperation)}

type aiConversationOperationView struct {
	ConversationID uint64    `json:"conversation_id"`
	Active         bool      `json:"active"`
	Cancellable    bool      `json:"cancellable"`
	StartedAt      time.Time `json:"started_at,omitempty"`
	LeaseExpiresAt time.Time `json:"lease_expires_at,omitempty"`
}

type aiConversationCancelResponse struct {
	ConversationID uint64 `json:"conversation_id"`
	Cancelled      bool   `json:"cancelled"`
	Active         bool   `json:"active"`
}

func registerAIConversationOperation(c *gin.Context, lease *aiConversationLease) func() {
	ctx, cancel := context.WithCancel(c.Request.Context())
	c.Request = c.Request.WithContext(ctx)
	entry := aiActiveOperation{
		userID:     lease.userID,
		leaseToken: lease.token,
		startedAt:  time.Now(),
		cancel:     cancel,
	}
	var previousCancel context.CancelFunc
	aiOperations.Lock()
	if previous, ok := aiOperations.byConversation[lease.conversationID]; ok && previous.leaseToken != lease.token {
		previousCancel = previous.cancel
	}
	aiOperations.byConversation[lease.conversationID] = entry
	aiOperations.Unlock()
	if previousCancel != nil {
		previousCancel()
	}
	return func() {
		cancel()
		aiOperations.Lock()
		current, ok := aiOperations.byConversation[lease.conversationID]
		if ok && current.leaseToken == lease.token {
			delete(aiOperations.byConversation, lease.conversationID)
		}
		aiOperations.Unlock()
	}
}

func getAIConversationOperation(c *gin.Context) (*aiConversationOperationView, error) {
	conv, err := requireOwnedAIConversation(c)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	view := &aiConversationOperationView{
		ConversationID: conv.ID,
		Active:         conv.ActiveTurnID != "" && conv.ActiveTurnExpiresAt.After(now),
		LeaseExpiresAt: conv.ActiveTurnExpiresAt,
	}
	aiOperations.Lock()
	entry, ok := aiOperations.byConversation[conv.ID]
	if ok && entry.userID == getUid(c) && entry.leaseToken == conv.ActiveTurnID {
		view.Cancellable = true
		view.StartedAt = entry.startedAt
	}
	aiOperations.Unlock()
	return view, nil
}

func cancelAIConversationOperation(c *gin.Context) (*aiConversationCancelResponse, error) {
	if APITokenFromContext(c) != nil {
		return nil, errors.New("this endpoint is not accessible by api token")
	}
	conv, err := requireOwnedAIConversation(c)
	if err != nil {
		return nil, err
	}
	response := &aiConversationCancelResponse{
		ConversationID: conv.ID,
		Active:         conv.ActiveTurnID != "" && conv.ActiveTurnExpiresAt.After(time.Now()),
	}
	var cancel context.CancelFunc
	aiOperations.Lock()
	entry, ok := aiOperations.byConversation[conv.ID]
	if ok && entry.userID == getUid(c) && entry.leaseToken == conv.ActiveTurnID {
		cancel = entry.cancel
		response.Cancelled = true
	}
	aiOperations.Unlock()
	if cancel != nil {
		cancel()
	}
	return response, nil
}

func requireOwnedAIConversation(c *gin.Context) (*model.AIConversation, error) {
	convID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || convID == 0 {
		return nil, errors.New("invalid conversation id")
	}
	var conv model.AIConversation
	if err := singleton.DB.Where("id = ? AND user_id = ?", convID, getUid(c)).First(&conv).Error; err != nil {
		return nil, errors.New("conversation not found or permission denied")
	}
	return &conv, nil
}
