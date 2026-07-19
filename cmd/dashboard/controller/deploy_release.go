package controller

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/goccy/go-json"
	"github.com/hashicorp/go-uuid"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"gorm.io/gorm"
)

func listDeployReleases(c *gin.Context) ([]*model.DeployRelease, error) {
	var releases []*model.DeployRelease
	if err := singleton.DB.Order("created_at DESC, id DESC").Find(&releases).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	return releases, nil
}

func getDeployRelease(c *gin.Context) (*model.DeployRelease, error) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		return nil, err
	}
	var release model.DeployRelease
	if err := singleton.DB.Preload("Targets", func(db *gorm.DB) *gorm.DB { return db.Order("server_name ASC") }).First(&release, id).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if !release.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	return &release, nil
}

func createDeployRelease(c *gin.Context) (uint64, error) {
	const multipartOverheadLimit = 12 << 20
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, model.MCPFsTransferMaxSize+multipartOverheadLimit)
	if err := c.Request.ParseMultipartForm(8 << 20); err != nil {
		return 0, fmt.Errorf("invalid or oversized deployment request: %w", err)
	}
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}
	metadata := c.PostForm("metadata")
	if len(metadata) == 0 || len(metadata) > 8<<20 {
		return 0, errors.New("deployment metadata is required and must not exceed 8 MiB")
	}
	var form model.DeployReleaseForm
	if err := json.Unmarshal([]byte(metadata), &form); err != nil {
		return 0, fmt.Errorf("invalid deployment metadata: %w", err)
	}
	if err := validateDeployReleaseForm(&form); err != nil {
		return 0, err
	}
	release := model.DeployRelease{
		Common: model.Common{UserID: getUid(c)}, Name: strings.TrimSpace(form.Name), SourceType: form.SourceType,
		TargetPath: strings.TrimSpace(form.TargetPath), ScriptSource: form.ScriptSource, ScriptID: form.ScriptID,
		TimeoutSeconds: form.TimeoutSeconds, Status: model.DeployStatusPending,
	}
	var err error
	var resolvedTargets []resolvedDeployTarget
	var templateUpdatedAt *time.Time
	if len(form.Targets) > 0 {
		resolvedTargets, templateUpdatedAt, err = resolveTemplateReleaseTargets(c, &release, &form)
		if err != nil {
			return 0, err
		}
	} else {
		servers, err := resolveDeployServers(c, form.ServerIDs)
		if err != nil {
			return 0, err
		}
		release.ServerIDs = append([]uint64(nil), form.ServerIDs...)
		if err := snapshotDeployScript(c, &release, &form); err != nil {
			return 0, err
		}
		for _, server := range servers {
			resolvedTargets = append(resolvedTargets, resolvedDeployTarget{Server: server, ScriptSource: release.ScriptSource, ScriptID: release.ScriptID, ScriptName: release.ScriptName, ScriptContent: release.ScriptContent, ScriptMode: model.DeployScriptModeReplace, ChangeKind: model.DeployChangeUnchanged})
		}
	}
	var uploadDir string
	if form.SourceType == model.DeploySourceLocal {
		if !callerIsAdmin(c) {
			return 0, singleton.Localizer.ErrorT("permission denied")
		}
		path, info, err := resolveDeployLocalSource(singleton.Conf.DeployLocalRoot, form.LocalPath)
		if err != nil {
			return 0, err
		}
		release.SourcePath, release.SourceName, release.SourceIsDir = path, filepath.Base(path), info.IsDir()
	} else {
		header, err := c.FormFile("file")
		if err != nil {
			return 0, errors.New("upload file is required")
		}
		path, name, err := saveDeployUpload(getUid(c), header)
		if err != nil {
			return 0, err
		}
		release.SourcePath, release.SourceName = path, name
		uploadDir = filepath.Dir(path)
	}

	err = singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&release).Error; err != nil {
			return err
		}
		if templateUpdatedAt != nil {
			var count int64
			if err := tx.Model(&model.DeployTemplate{}).Where("id = ? AND updated_at = ?", release.TemplateID, *templateUpdatedAt).Count(&count).Error; err != nil {
				return err
			}
			if count != 1 {
				return errors.New("deployment template changed while the release was being created")
			}
		}
		targets := make([]model.DeployReleaseTarget, 0, len(resolvedTargets))
		for _, item := range resolvedTargets {
			targets = append(targets, model.DeployReleaseTarget{
				Common: model.Common{UserID: release.UserID}, ReleaseID: release.ID, ServerID: item.Server.ID,
				ServerName: item.Server.Name, Status: model.DeployTargetPending, Phase: model.DeployPhaseWaiting,
				TemplateTargetID: item.TemplateTargetID, ScriptSource: item.ScriptSource, ScriptID: item.ScriptID,
				ScriptName: item.ScriptName, ScriptContent: item.ScriptContent, ScriptMode: item.ScriptMode, ChangeKind: item.ChangeKind,
			})
		}
		return tx.Create(&targets).Error
	})
	if err != nil {
		if uploadDir != "" {
			_ = os.RemoveAll(uploadDir)
		}
		return 0, newGormError("%v", err)
	}
	return release.ID, nil
}

func validateDeployReleaseForm(form *model.DeployReleaseForm) error {
	form.Name = strings.TrimSpace(form.Name)
	if form.Name == "" || len(form.Name) > 100 || strings.TrimSpace(form.TargetPath) == "" {
		return errors.New("name, target path and at least one server are required")
	}
	if err := validateLinuxTargetPath(form.TargetPath); err != nil {
		return err
	}
	if form.SourceType != model.DeploySourceLocal && form.SourceType != model.DeploySourceUpload {
		return errors.New("invalid source type")
	}
	if len(form.Targets) == 0 {
		if len(form.ServerIDs) == 0 {
			return errors.New("at least one server is required")
		}
		if form.ScriptSource != model.DeployScriptLibrary && form.ScriptSource != model.DeployScriptInline {
			return errors.New("invalid script source")
		}
	}
	if form.TimeoutSeconds == 0 {
		form.TimeoutSeconds = 300
	}
	if form.TimeoutSeconds < 1 || form.TimeoutSeconds > 3600 {
		return errors.New("timeout must be between 1 and 3600 seconds")
	}
	if len(form.ScriptContent) > 1<<20 {
		return errors.New("inline script must not exceed 1 MiB")
	}
	return nil
}

func resolveTemplateReleaseTargets(c *gin.Context, release *model.DeployRelease, form *model.DeployReleaseForm) ([]resolvedDeployTarget, *time.Time, error) {
	if form.TemplateID == 0 {
		return nil, nil, errors.New("deployment template is required")
	}
	var template model.DeployTemplate
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		return tx.Preload("Targets").First(&template, form.TemplateID).Error
	}); err != nil {
		return nil, nil, errors.New("deployment template does not exist")
	}
	if !template.HasPermission(c) {
		return nil, nil, singleton.Localizer.ErrorT("permission denied")
	}
	resolved, err := resolveDeployTargetForms(c, form.Targets, template.CommonScriptContent != "")
	if err != nil {
		return nil, nil, err
	}
	baseline := make(map[uint64]model.DeployTemplateTarget, len(template.Targets))
	for _, target := range template.Targets {
		baseline[target.ServerID] = target
	}
	release.TemplateID, release.TemplateName = template.ID, template.Name
	release.ScriptSource, release.ScriptID = template.CommonScriptSource, template.CommonScriptID
	release.ScriptName, release.ScriptContent = template.CommonScriptName, template.CommonScriptContent
	release.ServerIDs = make([]uint64, 0, len(resolved))
	finalServers := make(map[uint64]struct{}, len(resolved))
	for i := range resolved {
		serverID := resolved[i].Server.ID
		release.ServerIDs = append(release.ServerIDs, serverID)
		finalServers[serverID] = struct{}{}
		if original, exists := baseline[serverID]; exists {
			resolved[i].TemplateTargetID = original.ID
			resolved[i].ChangeKind = model.DeployChangeUnchanged
			if original.ScriptMode != resolved[i].ScriptMode || original.ScriptSource != resolved[i].ScriptSource || original.ScriptID != resolved[i].ScriptID || (original.ScriptSource == model.DeployScriptInline && (original.ScriptName != resolved[i].ScriptName || original.ScriptContent != resolved[i].ScriptContent)) {
				resolved[i].ChangeKind = model.DeployChangeScriptReplaced
			}
		} else {
			resolved[i].ChangeKind = model.DeployChangeServerAdded
		}
	}
	for serverID := range baseline {
		if _, exists := finalServers[serverID]; !exists {
			release.RemovedServerIDs = append(release.RemovedServerIDs, serverID)
		}
	}
	updatedAt := template.UpdatedAt
	return resolved, &updatedAt, nil
}

func resolveDeployServers(c *gin.Context, ids []uint64) ([]*model.Server, error) {
	seen := make(map[uint64]struct{}, len(ids))
	servers := make([]*model.Server, 0, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			return nil, errors.New("duplicate server id")
		}
		seen[id] = struct{}{}
		server, _ := singleton.ServerShared.Get(id)
		if server == nil {
			var stored model.Server
			if err := singleton.DB.First(&stored, id).Error; err != nil {
				return nil, singleton.Localizer.ErrorT("server not found")
			}
			server = &stored
		}
		if !server.HasPermission(c) {
			return nil, singleton.Localizer.ErrorT("permission denied")
		}
		servers = append(servers, server)
	}
	return servers, nil
}

func snapshotDeployScript(c *gin.Context, release *model.DeployRelease, form *model.DeployReleaseForm) error {
	if form.ScriptSource == model.DeployScriptInline {
		if strings.TrimSpace(form.ScriptContent) == "" {
			return errors.New("inline script is required")
		}
		release.ScriptName = strings.TrimSpace(form.ScriptName)
		if release.ScriptName == "" {
			release.ScriptName = "Inline script"
		}
		release.ScriptContent = form.ScriptContent
		return nil
	}
	var script model.DeployScript
	if form.ScriptID == 0 || singleton.DB.First(&script, form.ScriptID).Error != nil {
		return errors.New("selected script does not exist")
	}
	if !script.HasPermission(c) {
		return singleton.Localizer.ErrorT("permission denied")
	}
	if script.ServerID != 0 {
		if len(form.ServerIDs) != 1 || form.ServerIDs[0] != script.ServerID {
			return errors.New("selected script is dedicated to another server")
		}
	}
	if len(script.Content) > 1<<20 {
		return errors.New("selected script exceeds 1 MiB limit")
	}
	release.ScriptID, release.ScriptName, release.ScriptContent = script.ID, script.Name, script.Content
	return nil
}

func batchDeleteDeployReleases(c *gin.Context) (any, error) {
	var ids []uint64
	if err := c.ShouldBindJSON(&ids); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	var releases []model.DeployRelease
	if err := singleton.DB.Find(&releases, ids).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if len(releases) != len(ids) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	for i := range releases {
		if !releases[i].HasPermission(c) {
			return nil, singleton.Localizer.ErrorT("permission denied")
		}
		if releases[i].Status == model.DeployStatusRunning {
			return nil, errors.New("running release cannot be deleted")
		}
	}
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Unscoped().Where("id IN ? AND status <> ?", ids, model.DeployStatusRunning).Delete(&model.DeployRelease{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != int64(len(releases)) {
			return errors.New("a selected release started running; delete aborted")
		}
		if err := tx.Unscoped().Delete(&model.DeployReleaseTarget{}, "release_id IN ?", ids).Error; err != nil {
			return err
		}
		return nil
	}); err != nil {
		return nil, newGormError("%v", err)
	}
	for _, release := range releases {
		if release.SourceType == model.DeploySourceUpload {
			_ = os.RemoveAll(filepath.Dir(release.SourcePath))
		}
	}
	return nil, nil
}

func copyDeployRelease(c *gin.Context) (uint64, error) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		return 0, err
	}
	var source model.DeployRelease
	if err := singleton.DB.Preload("Targets").First(&source, id).Error; err != nil {
		return 0, newGormError("%v", err)
	}
	if !source.HasPermission(c) {
		return 0, singleton.Localizer.ErrorT("permission denied")
	}
	copyRow := source
	copyRow.Common = model.Common{UserID: getUid(c)}
	copyRow.Name += " Copy"
	copyRow.Status = model.DeployStatusPending
	copyRow.RunByUserID = 0
	copyRow.StartedAt, copyRow.FinishedAt, copyRow.Error, copyRow.Targets = nil, nil, "", nil
	var copiedDir string
	if source.SourceType == model.DeploySourceUpload {
		newID, err := uuid.GenerateUUID()
		if err != nil {
			return 0, err
		}
		copiedDir = filepath.Join("data", "deploy", "uploads", fmt.Sprint(getUid(c)), newID)
		if err := os.MkdirAll(copiedDir, 0750); err != nil {
			return 0, err
		}
		copyRow.SourcePath = filepath.Join(copiedDir, "artifact")
		if err := copyDeployFile(source.SourcePath, copyRow.SourcePath); err != nil {
			_ = os.RemoveAll(copiedDir)
			return 0, err
		}
	}
	err = singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&copyRow).Error; err != nil {
			return err
		}
		targets := make([]model.DeployReleaseTarget, 0, len(source.Targets))
		for _, old := range source.Targets {
			targets = append(targets, model.DeployReleaseTarget{Common: model.Common{UserID: getUid(c)}, ReleaseID: copyRow.ID, ServerID: old.ServerID, ServerName: old.ServerName, Status: model.DeployTargetPending, Phase: model.DeployPhaseWaiting, TemplateTargetID: old.TemplateTargetID, ScriptSource: old.ScriptSource, ScriptID: old.ScriptID, ScriptName: old.ScriptName, ScriptContent: old.ScriptContent, ScriptMode: old.ScriptMode, ChangeKind: old.ChangeKind})
		}
		return tx.Create(&targets).Error
	})
	if err != nil {
		if copiedDir != "" {
			_ = os.RemoveAll(copiedDir)
		}
		return 0, newGormError("%v", err)
	}
	return copyRow.ID, nil
}

func copyDeployFile(source, target string) error {
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	return errors.Join(copyErr, closeErr)
}
