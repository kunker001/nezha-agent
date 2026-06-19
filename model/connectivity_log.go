package model

import "time"

const (
	ConnectivityEventOnline  = 1
	ConnectivityEventOffline = 2
)

type ServerConnectivityLog struct {
	ID         uint64    `gorm:"primaryKey" json:"id"`
	CreatedAt  time.Time `gorm:"index" json:"created_at"`
	ServerID   uint64    `gorm:"index" json:"server_id"`
	ServerName string    `gorm:"type:varchar(255)" json:"server_name"`
	Event      uint8     `gorm:"index" json:"event"` // 1: Online, 2: Offline
}

func (ServerConnectivityLog) TableName() string {
	return "server_connectivity_logs"
}
