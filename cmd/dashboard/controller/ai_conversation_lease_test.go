package controller

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func TestAIConversationLeaseSerializesTurnsAndRecoversExpiry(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	conv := model.AIConversation{Common: model.Common{UserID: 100}, ModelID: 1, Title: "lease"}
	require.NoError(t, singleton.DB.Create(&conv).Error)
	c := aiChatCtx(t, 100, map[string]any{"message": "test"})

	first, err := claimAIConversationLease(c, conv.ID)
	require.NoError(t, err)
	_, err = claimAIConversationLease(c, conv.ID)
	require.Error(t, err)
	require.Contains(t, err.Error(), "conversation is busy")
	first.release()

	second, err := claimAIConversationLease(c, conv.ID)
	require.NoError(t, err)
	require.NoError(t, second.refresh())
	second.release()

	require.NoError(t, singleton.DB.Model(&model.AIConversation{}).Where("id = ?", conv.ID).Updates(map[string]any{
		"active_turn_id":         "abandoned",
		"active_turn_expires_at": time.Now().Add(-time.Minute),
	}).Error)
	recovered, err := claimAIConversationLease(c, conv.ID)
	require.NoError(t, err)
	recovered.release()
}
