package controller

import (
	"errors"
	"net/http"
	"path"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"gorm.io/gorm"
)

const maxDeployTargets = 100

type resolvedDeployTarget struct {
	Server           *model.Server
	ScriptSource     string
	ScriptID         uint64
	ScriptName       string
	ScriptContent    string
	TemplateTargetID uint64
	ChangeKind       string
}

func listDeployTemplates(c *gin.Context) ([]*model.DeployTemplate, error) {
	var templates []*model.DeployTemplate
	if err := singleton.DB.Preload("Targets").Order("updated_at DESC, id DESC").Find(&templates).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	return templates, nil
}

func getDeployTemplate(c *gin.Context) (*model.DeployTemplate, error) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		return nil, err
	}
	var template model.DeployTemplate
	if err := singleton.DB.Preload("Targets", func(db *gorm.DB) *gorm.DB { return db.Order("server_name ASC") }).First(&template, id).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if !template.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	return &template, nil
}

func createDeployTemplate(c *gin.Context) (uint64, error) {
	form, targets, err := bindAndResolveDeployTemplate(c)
	if err != nil {
		return 0, err
	}
	template := model.DeployTemplate{Common: model.Common{UserID: getUid(c)}, Name: strings.TrimSpace(form.Name), Description: strings.TrimSpace(form.Description), TargetPath: path.Clean(form.TargetPath)}
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&template).Error; err != nil {
			return err
		}
		return tx.Create(buildDeployTemplateTargets(template.ID, getUid(c), targets)).Error
	}); err != nil {
		return 0, newGormError("%v", err)
	}
	return template.ID, nil
}

func updateDeployTemplate(c *gin.Context) (any, error) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		return nil, err
	}
	var template model.DeployTemplate
	if err := singleton.DB.First(&template, id).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if !template.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	form, targets, err := bindAndResolveDeployTemplate(c)
	if err != nil {
		return nil, err
	}
	template.Name, template.Description, template.TargetPath = strings.TrimSpace(form.Name), strings.TrimSpace(form.Description), path.Clean(form.TargetPath)
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Save(&template).Error; err != nil {
			return err
		}
		if err := tx.Unscoped().Delete(&model.DeployTemplateTarget{}, "template_id = ?", template.ID).Error; err != nil {
			return err
		}
		return tx.Create(buildDeployTemplateTargets(template.ID, template.UserID, targets)).Error
	}); err != nil {
		return nil, newGormError("%v", err)
	}
	return nil, nil
}

func copyDeployTemplate(c *gin.Context) (uint64, error) {
	source, err := getDeployTemplate(c)
	if err != nil {
		return 0, err
	}
	copyRow := model.DeployTemplate{Common: model.Common{UserID: getUid(c)}, Name: source.Name + " Copy", Description: source.Description, TargetPath: source.TargetPath}
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&copyRow).Error; err != nil {
			return err
		}
		targets := make([]model.DeployTemplateTarget, 0, len(source.Targets))
		for _, item := range source.Targets {
			targets = append(targets, model.DeployTemplateTarget{Common: model.Common{UserID: getUid(c)}, TemplateID: copyRow.ID, ServerID: item.ServerID, ServerName: item.ServerName, ScriptSource: item.ScriptSource, ScriptID: item.ScriptID, ScriptName: item.ScriptName, ScriptContent: item.ScriptContent})
		}
		return tx.Create(&targets).Error
	}); err != nil {
		return 0, newGormError("%v", err)
	}
	return copyRow.ID, nil
}

func batchDeleteDeployTemplates(c *gin.Context) (any, error) {
	var ids []uint64
	if err := c.ShouldBindJSON(&ids); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	var templates []model.DeployTemplate
	if err := singleton.DB.Find(&templates, ids).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if len(templates) != len(ids) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	for i := range templates {
		if !templates[i].HasPermission(c) {
			return nil, singleton.Localizer.ErrorT("permission denied")
		}
	}
	if err := singleton.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Unscoped().Delete(&model.DeployTemplateTarget{}, "template_id IN ?", ids).Error; err != nil {
			return err
		}
		return tx.Unscoped().Delete(&model.DeployTemplate{}, "id IN ?", ids).Error
	}); err != nil {
		return nil, newGormError("%v", err)
	}
	return nil, nil
}

func bindAndResolveDeployTemplate(c *gin.Context) (*model.DeployTemplateForm, []resolvedDeployTarget, error) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<20)
	var form model.DeployTemplateForm
	if err := c.ShouldBindJSON(&form); err != nil {
		return nil, nil, err
	}
	if strings.TrimSpace(form.Name) == "" || len(form.Name) > 100 || len(form.Description) > 500 {
		return nil, nil, errors.New("template name is required and must not exceed 100 characters")
	}
	if err := validateLinuxTargetPath(form.TargetPath); err != nil {
		return nil, nil, err
	}
	targets, err := resolveDeployTargetForms(c, form.Targets)
	return &form, targets, err
}

func validateLinuxTargetPath(value string) error {
	value = strings.TrimSpace(value)
	if !path.IsAbs(value) || strings.ContainsRune(value, 0) || strings.Contains(value, "\\") {
		return errors.New("target path must be an absolute Linux path")
	}
	return nil
}

func resolveDeployTargetForms(c *gin.Context, forms []model.DeployTargetScriptForm) ([]resolvedDeployTarget, error) {
	if len(forms) == 0 || len(forms) > maxDeployTargets {
		return nil, errors.New("template must contain between 1 and 100 servers")
	}
	ids := make([]uint64, 0, len(forms))
	seen := make(map[uint64]struct{}, len(forms))
	for _, form := range forms {
		if form.ServerID == 0 {
			return nil, errors.New("server id is required")
		}
		if _, exists := seen[form.ServerID]; exists {
			return nil, errors.New("each server may appear only once")
		}
		seen[form.ServerID] = struct{}{}
		ids = append(ids, form.ServerID)
	}
	servers, err := resolveDeployServers(c, ids)
	if err != nil {
		return nil, err
	}
	serverMap := make(map[uint64]*model.Server, len(servers))
	for _, server := range servers {
		serverMap[server.ID] = server
	}
	resolved := make([]resolvedDeployTarget, 0, len(forms))
	for _, form := range forms {
		item := resolvedDeployTarget{Server: serverMap[form.ServerID], ScriptSource: form.ScriptSource}
		switch form.ScriptSource {
		case model.DeployScriptLibrary:
			var script model.DeployScript
			if form.ScriptID == 0 || singleton.DB.First(&script, form.ScriptID).Error != nil {
				return nil, errors.New("selected script does not exist")
			}
			if !script.HasPermission(c) {
				return nil, singleton.Localizer.ErrorT("permission denied")
			}
			if len(script.Content) > 1<<20 {
				return nil, errors.New("selected script exceeds 1 MiB limit")
			}
			item.ScriptID, item.ScriptName, item.ScriptContent = script.ID, script.Name, script.Content
		case model.DeployScriptInline:
			item.ScriptName, item.ScriptContent = strings.TrimSpace(form.ScriptName), form.ScriptContent
			if item.ScriptName == "" || strings.TrimSpace(item.ScriptContent) == "" {
				return nil, errors.New("inline script name and content are required")
			}
			if len(item.ScriptName) > 100 || len(item.ScriptContent) > 1<<20 {
				return nil, errors.New("inline script name or content exceeds limit")
			}
		default:
			return nil, errors.New("invalid script source")
		}
		resolved = append(resolved, item)
	}
	return resolved, nil
}

func buildDeployTemplateTargets(templateID, userID uint64, targets []resolvedDeployTarget) []model.DeployTemplateTarget {
	rows := make([]model.DeployTemplateTarget, 0, len(targets))
	for _, item := range targets {
		rows = append(rows, model.DeployTemplateTarget{Common: model.Common{UserID: userID}, TemplateID: templateID, ServerID: item.Server.ID, ServerName: item.Server.Name, ScriptSource: item.ScriptSource, ScriptID: item.ScriptID, ScriptName: item.ScriptName, ScriptContent: item.ScriptContent})
	}
	return rows
}
