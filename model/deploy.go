package model

import (
	"time"

	"github.com/goccy/go-json"
	"gorm.io/gorm"
)

const (
	DeploySourceLocal  = "local_path"
	DeploySourceUpload = "upload"

	DeployScriptLibrary = "library"
	DeployScriptInline  = "inline"

	DeployStatusPending         = "pending"
	DeployStatusRunning         = "running"
	DeployStatusSucceeded       = "succeeded"
	DeployStatusPartiallyFailed = "partially_failed"
	DeployStatusFailed          = "failed"

	DeployTargetPending   = "pending"
	DeployTargetRunning   = "running"
	DeployTargetSucceeded = "succeeded"
	DeployTargetFailed    = "failed"

	DeployPhaseWaiting      = "waiting"
	DeployPhasePreparing    = "preparing"
	DeployPhaseTransferring = "transferring"
	DeployPhaseVerifying    = "verifying"
	DeployPhaseExtracting   = "extracting"
	DeployPhaseExecuting    = "executing"
	DeployPhaseFinished     = "finished"
)

type DeployScript struct {
	Common
	Name        string `json:"name" gorm:"size:100;not null"`
	Content     string `json:"content" gorm:"type:text;not null"`
	Description string `json:"description,omitempty" gorm:"size:500"`
}

type DeployRelease struct {
	Common
	Name           string                `json:"name" gorm:"size:100;not null"`
	SourceType     string                `json:"source_type" gorm:"size:20;not null"`
	SourcePath     string                `json:"-" gorm:"type:text;not null"`
	SourceName     string                `json:"source_name" gorm:"size:255;not null"`
	SourceIsDir    bool                  `json:"source_is_dir"`
	TargetPath     string                `json:"target_path" gorm:"type:text;not null"`
	ScriptSource   string                `json:"script_source" gorm:"size:20;not null"`
	ScriptID       uint64                `json:"script_id,omitempty"`
	ScriptName     string                `json:"script_name" gorm:"size:100"`
	ScriptContent  string                `json:"script_content" gorm:"type:text;not null"`
	TimeoutSeconds uint32                `json:"timeout_seconds" gorm:"not null;default:300"`
	Status         string                `json:"status" gorm:"size:32;index;not null"`
	ServerIDsRaw   string                `json:"-" gorm:"type:text;not null"`
	ServerIDs      []uint64              `json:"server_ids" gorm:"-"`
	StartedAt      *time.Time            `json:"started_at,omitempty"`
	FinishedAt     *time.Time            `json:"finished_at,omitempty"`
	Error          string                `json:"error,omitempty" gorm:"type:text"`
	RunByUserID    uint64                `json:"-" gorm:"index"`
	Targets        []DeployReleaseTarget `json:"targets,omitempty" gorm:"foreignKey:ReleaseID"`
}

func (r *DeployRelease) BeforeSave(*gorm.DB) error {
	raw, err := json.Marshal(r.ServerIDs)
	if err != nil {
		return err
	}
	r.ServerIDsRaw = string(raw)
	return nil
}

func (r *DeployRelease) AfterFind(*gorm.DB) error {
	if r.ServerIDsRaw == "" {
		r.ServerIDs = nil
		return nil
	}
	return json.Unmarshal([]byte(r.ServerIDsRaw), &r.ServerIDs)
}

type DeployReleaseTarget struct {
	Common
	ReleaseID        uint64     `json:"release_id" gorm:"index;not null"`
	ServerID         uint64     `json:"server_id" gorm:"index;not null"`
	ServerName       string     `json:"server_name" gorm:"size:255;not null"`
	Status           string     `json:"status" gorm:"size:20;index;not null"`
	Phase            string     `json:"phase" gorm:"size:20;not null"`
	BytesTransferred int64      `json:"bytes_transferred"`
	ArtifactSHA256   string     `json:"artifact_sha256,omitempty" gorm:"size:64"`
	DurationMs       int64      `json:"duration_ms,omitempty"`
	ExitCode         *int       `json:"exit_code,omitempty"`
	Stdout           string     `json:"stdout,omitempty" gorm:"type:text"`
	Stderr           string     `json:"stderr,omitempty" gorm:"type:text"`
	StdoutTruncated  bool       `json:"stdout_truncated,omitempty"`
	StderrTruncated  bool       `json:"stderr_truncated,omitempty"`
	StartedAt        *time.Time `json:"started_at,omitempty"`
	FinishedAt       *time.Time `json:"finished_at,omitempty"`
	Error            string     `json:"error,omitempty" gorm:"type:text"`
}

type DeployScriptForm struct {
	Name        string `json:"name" binding:"required,max=100"`
	Content     string `json:"content" binding:"required"`
	Description string `json:"description" binding:"max=500"`
}

type DeployReleaseForm struct {
	Name           string   `json:"name" binding:"required,max=100"`
	SourceType     string   `json:"source_type" binding:"required"`
	LocalPath      string   `json:"local_path"`
	TargetPath     string   `json:"target_path" binding:"required"`
	ServerIDs      []uint64 `json:"server_ids" binding:"required,min=1"`
	ScriptSource   string   `json:"script_source" binding:"required"`
	ScriptID       uint64   `json:"script_id"`
	ScriptName     string   `json:"script_name"`
	ScriptContent  string   `json:"script_content"`
	TimeoutSeconds uint32   `json:"timeout_seconds"`
}
