package controller

import (
	"errors"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func listRejectedAgentDevices(c *gin.Context) ([]model.RejectedAgentDevice, error) {
	var devices []model.RejectedAgentDevice
	if err := singleton.DB.Where("status = ?", model.RejectedAgentPending).Order("updated_at desc").Find(&devices).Error; err != nil {
		return nil, err
	}
	return devices, nil
}

type approveRejectedAgentDeviceForm struct {
	UserID uint64 `json:"user_id"`
}

func approveRejectedAgentDevice(c *gin.Context) (any, error) {
	id := c.Param("id")
	var form approveRejectedAgentDeviceForm
	if err := c.ShouldBindJSON(&form); err != nil {
		return nil, err
	}

	var device model.RejectedAgentDevice
	if err := singleton.DB.First(&device, id).Error; err != nil {
		return nil, err
	}
	if device.Status != model.RejectedAgentPending {
		return nil, errors.New("device is no longer pending")
	}
	if form.UserID != 0 {
		var user model.User
		if err := singleton.DB.First(&user, form.UserID).Error; err != nil {
			return nil, errors.New("target user not found")
		}
	}
	if err := singleton.DB.Model(&device).Updates(map[string]any{
		"status":           model.RejectedAgentApproved,
		"approved_user_id": form.UserID,
	}).Error; err != nil {
		return nil, err
	}
	singleton.OnRejectedAgentDeviceUpdate(&device, form.UserID)
	return nil, nil
}

func denyRejectedAgentDevice(c *gin.Context) (any, error) {
	if err := singleton.DB.Model(&model.RejectedAgentDevice{}).Where("id = ? AND status = ?", c.Param("id"), model.RejectedAgentPending).Updates(map[string]any{"status": model.RejectedAgentDenied}).Error; err != nil {
		return nil, err
	}
	return nil, nil
}
