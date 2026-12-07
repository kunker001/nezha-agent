package model

import "time"

const (
	DiskScanTypeDir        = "dir"
	DiskScanTypeLargeFiles = "large_files"
)

// DiskScanCache persists the latest directory analysis or large-file scan result
// per (server_id, scan_type, target_path) in SQLite so users can inspect prior
// results without automatically triggering expensive remote du/find scans.
type DiskScanCache struct {
	ID            uint64    `gorm:"primaryKey" json:"id"`
	ServerID      uint64    `gorm:"not null;uniqueIndex:idx_disk_scan_key;index" json:"server_id"`
	ScanType      string    `gorm:"type:varchar(32);not null;uniqueIndex:idx_disk_scan_key" json:"scan_type"`
	TargetPath    string    `gorm:"type:varchar(1024);not null;uniqueIndex:idx_disk_scan_key" json:"target_path"`
	OneFileSystem bool      `gorm:"not null;default:true" json:"one_file_system"`
	MinSizeMB     int       `gorm:"not null;default:0" json:"min_size_mb"`
	LimitCount    int       `gorm:"not null;default:0" json:"limit_count"`
	TotalBytes    int64     `gorm:"not null;default:0" json:"total_bytes"`
	ItemCount     int       `gorm:"not null;default:0" json:"item_count"`
	DurationMs    int64     `gorm:"not null;default:0" json:"duration_ms"`
	PayloadJSON   string    `gorm:"type:text;not null" json:"-"`
	PayloadSize   int       `gorm:"not null;default:0" json:"payload_size"`
	ScannedAt     time.Time `gorm:"not null;index" json:"scanned_at"`
}
