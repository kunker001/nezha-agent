package controller

import (
	"errors"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

const aiConversationLeaseTTL = 15 * time.Minute

type aiConversationLease struct {
	conversationID uint64
	userID         uint64
	token          string
}

func claimAIConversationLease(c *gin.Context, conversationID uint64) (*aiConversationLease, error) {
	token, err := newAIRandomID()
	if err != nil {
		return nil, err
	}
	userID := getUid(c)
	now := time.Now()
	res := singleton.DB.Model(&model.AIConversation{}).
		Where(
			"id = ? AND user_id = ? AND (active_turn_id = ? OR active_turn_expires_at <= ?)",
			conversationID, userID, "", now,
		).
		Updates(map[string]any{
			"active_turn_id":         token,
			"active_turn_expires_at": now.Add(aiConversationLeaseTTL),
		})
	if res.Error != nil {
		return nil, newGormError("%v", res.Error)
	}
	if res.RowsAffected != 1 {
		return nil, errors.New("conversation is busy with another AI operation")
	}
	return &aiConversationLease{conversationID: conversationID, userID: userID, token: token}, nil
}

func (lease *aiConversationLease) refresh() error {
	if lease == nil {
		return errors.New("AI conversation lease required")
	}
	res := singleton.DB.Model(&model.AIConversation{}).
		Where("id = ? AND user_id = ? AND active_turn_id = ?", lease.conversationID, lease.userID, lease.token).
		Update("active_turn_expires_at", time.Now().Add(aiConversationLeaseTTL))
	if res.Error != nil {
		return newGormError("%v", res.Error)
	}
	if res.RowsAffected != 1 {
		return errors.New("AI conversation lease was lost")
	}
	return nil
}

func (lease *aiConversationLease) release() {
	if lease == nil {
		return
	}
	_ = singleton.DB.Model(&model.AIConversation{}).
		Where("id = ? AND user_id = ? AND active_turn_id = ?", lease.conversationID, lease.userID, lease.token).
		Updates(map[string]any{
			"active_turn_id":         "",
			"active_turn_expires_at": time.Time{},
		}).Error
}
