package singleton

import (
	"errors"

	"github.com/nezhahq/nezha/model"
	"gorm.io/gorm"
)

func RecordRejectedAgentDevice(uuid, secret, ip string) {
	if secret == "" || DB == nil {
		return
	}
	hash := model.AgentSecretFingerprint(secret)
	var device model.RejectedAgentDevice
	err := DB.Where("secret_hash = ?", hash).First(&device).Error
	if err == nil {
		updates := map[string]any{"client_uuid": uuid, "last_ip": ip, "attempts": device.Attempts + 1}
		if device.Status == model.RejectedAgentDenied {
			updates["status"] = model.RejectedAgentPending
		}
		_ = DB.Model(&device).Updates(updates).Error
		return
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return
	}
	_ = DB.Create(&model.RejectedAgentDevice{
		ClientUUID: uuid, SecretHash: hash, SecretHint: model.AgentSecretHint(secret), LastIP: ip,
		Status: model.RejectedAgentPending, Attempts: 1,
	}).Error
}
