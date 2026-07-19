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

	DeployScriptModeCommon  = "common"
	DeployScriptModePrepend = "prepend"
	DeployScriptModeAppend  = "append"
	DeployScriptModeReplace = "replace"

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

	DeployChangeUnchanged      = "unchanged"
	DeployChangeScriptReplaced = "script_replaced"
	DeployChangeServerAdded    = "server_added"
)

type DeployScript struct {
	Common
	Name        string `json:"name" gorm:"size:100;not null"`
	Content     string `json:"content" gorm:"type:text;not null"`
	Description string `json:"description,omitempty" gorm:"size:500"`
	ServerID    uint64 `json:"server_id,omitempty" gorm:"index"`
	ServerName  string `json:"server_name,omitempty" gorm:"size:255"`
}

type DeployTemplate struct {
	Common
	Name                string                 `json:"name" gorm:"size:100;not null"`
	Description         string                 `json:"description,omitempty" gorm:"size:500"`
	TargetPath          string                 `json:"target_path" gorm:"type:text;not null"`
	CommonScriptSource  string                 `json:"common_script_source,omitempty" gorm:"size:20"`
	CommonScriptID      uint64                 `json:"common_script_id,omitempty"`
	CommonScriptName    string                 `json:"common_script_name,omitempty" gorm:"size:100"`
	CommonScriptContent string                 `json:"common_script_content,omitempty" gorm:"type:text"`
	Targets             []DeployTemplateTarget `json:"targets,omitempty" gorm:"foreignKey:TemplateID"`
}

type DeployTemplateTarget struct {
	Common
	TemplateID    uint64 `json:"template_id" gorm:"not null;uniqueIndex:idx_deploy_template_server"`
	ServerID      uint64 `json:"server_id" gorm:"not null;uniqueIndex:idx_deploy_template_server"`
	ServerName    string `json:"server_name" gorm:"size:255;not null"`
	ScriptSource  string `json:"script_source" gorm:"size:20;not null"`
	ScriptID      uint64 `json:"script_id,omitempty"`
	ScriptName    string `json:"script_name" gorm:"size:100;not null"`
	ScriptContent string `json:"script_content,omitempty" gorm:"type:text"`
	ScriptMode    string `json:"script_mode,omitempty" gorm:"size:20;not null;default:replace"`
}

type DeployRelease struct {
	Common
	Name                string                `json:"name" gorm:"size:100;not null"`
	SourceType          string                `json:"source_type" gorm:"size:20;not null"`
	SourcePath          string                `json:"-" gorm:"type:text;not null"`
	SourceName          string                `json:"source_name" gorm:"size:255;not null"`
	SourceIsDir         bool                  `json:"source_is_dir"`
	TargetPath          string                `json:"target_path" gorm:"type:text;not null"`
	ScriptSource        string                `json:"script_source" gorm:"size:20;not null"`
	ScriptID            uint64                `json:"script_id,omitempty"`
	ScriptName          string                `json:"script_name" gorm:"size:100"`
	ScriptContent       string                `json:"script_content" gorm:"type:text;not null"`
	TimeoutSeconds      uint32                `json:"timeout_seconds" gorm:"not null;default:300"`
	Status              string                `json:"status" gorm:"size:32;index;not null"`
	ServerIDsRaw        string                `json:"-" gorm:"type:text;not null"`
	ServerIDs           []uint64              `json:"server_ids" gorm:"-"`
	StartedAt           *time.Time            `json:"started_at,omitempty"`
	FinishedAt          *time.Time            `json:"finished_at,omitempty"`
	Error               string                `json:"error,omitempty" gorm:"type:text"`
	RunByUserID         uint64                `json:"-" gorm:"index"`
	TemplateID          uint64                `json:"template_id,omitempty" gorm:"index"`
	TemplateName        string                `json:"template_name,omitempty" gorm:"size:100"`
	RemovedServerIDsRaw string                `json:"-" gorm:"type:text"`
	RemovedServerIDs    []uint64              `json:"removed_server_ids,omitempty" gorm:"-"`
	Targets             []DeployReleaseTarget `json:"targets,omitempty" gorm:"foreignKey:ReleaseID"`
}

func (r *DeployRelease) BeforeSave(*gorm.DB) error {
	raw, err := json.Marshal(r.ServerIDs)
	if err != nil {
		return err
	}
	r.ServerIDsRaw = string(raw)
	removed, err := json.Marshal(r.RemovedServerIDs)
	if err != nil {
		return err
	}
	r.RemovedServerIDsRaw = string(removed)
	return nil
}

func (r *DeployRelease) AfterFind(*gorm.DB) error {
	if r.ServerIDsRaw == "" {
		r.ServerIDs = nil
		return nil
	}
	if err := json.Unmarshal([]byte(r.ServerIDsRaw), &r.ServerIDs); err != nil {
		return err
	}
	if r.RemovedServerIDsRaw != "" {
		return json.Unmarshal([]byte(r.RemovedServerIDsRaw), &r.RemovedServerIDs)
	}
	return nil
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
	TemplateTargetID uint64     `json:"template_target_id,omitempty" gorm:"index"`
	ScriptSource     string     `json:"script_source,omitempty" gorm:"size:20"`
	ScriptID         uint64     `json:"script_id,omitempty"`
	ScriptName       string     `json:"script_name,omitempty" gorm:"size:100"`
	ScriptContent    string     `json:"script_content,omitempty" gorm:"type:text"`
	ChangeKind       string     `json:"change_kind,omitempty" gorm:"size:24"`
	ScriptMode       string     `json:"script_mode,omitempty" gorm:"size:20;not null;default:replace"`
}

type DeployScriptForm struct {
	Name        string `json:"name" binding:"required,max=100"`
	Content     string `json:"content" binding:"required"`
	Description string `json:"description" binding:"max=500"`
	ServerID    uint64 `json:"server_id"`
}

type DeployReleaseForm struct {
	Name           string                   `json:"name" binding:"required,max=100"`
	SourceType     string                   `json:"source_type" binding:"required"`
	LocalPath      string                   `json:"local_path"`
	TargetPath     string                   `json:"target_path" binding:"required"`
	ServerIDs      []uint64                 `json:"server_ids" binding:"required,min=1"`
	ScriptSource   string                   `json:"script_source" binding:"required"`
	ScriptID       uint64                   `json:"script_id"`
	ScriptName     string                   `json:"script_name"`
	ScriptContent  string                   `json:"script_content"`
	TimeoutSeconds uint32                   `json:"timeout_seconds"`
	TemplateID     uint64                   `json:"template_id"`
	Targets        []DeployTargetScriptForm `json:"targets"`
}

type DeployTargetScriptForm struct {
	ServerID      uint64 `json:"server_id"`
	ScriptSource  string `json:"script_source"`
	ScriptID      uint64 `json:"script_id"`
	ScriptName    string `json:"script_name"`
	ScriptContent string `json:"script_content"`
	ScriptMode    string `json:"script_mode"`
}

type DeployTemplateForm struct {
	Name                string                   `json:"name"`
	Description         string                   `json:"description"`
	TargetPath          string                   `json:"target_path"`
	Targets             []DeployTargetScriptForm `json:"targets"`
	CommonScriptSource  string                   `json:"common_script_source"`
	CommonScriptID      uint64                   `json:"common_script_id"`
	CommonScriptName    string                   `json:"common_script_name"`
	CommonScriptContent string                   `json:"common_script_content"`
}
