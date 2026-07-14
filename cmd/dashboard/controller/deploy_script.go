package controller

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func listDeployScripts(c *gin.Context) ([]*model.DeployScript, error) {
	var scripts []*model.DeployScript
	if err := singleton.DB.Order("updated_at DESC, id DESC").Find(&scripts).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	visible := scripts[:0]
	for _, script := range scripts {
		if !script.HasPermission(c) {
			continue
		}
		if script.ServerID != 0 {
			if token := APITokenFromContext(c); token != nil && !token.CanAccessServer(script.ServerID) {
				continue
			}
		}
		visible = append(visible, script)
	}
	return visible, nil
}

func createDeployScript(c *gin.Context) (uint64, error) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, (1<<20)+(64<<10))
	var form model.DeployScriptForm
	if err := c.ShouldBindJSON(&form); err != nil {
		return 0, err
	}
	if len(form.Content) > 1<<20 {
		return 0, errors.New("script content must not exceed 1 MiB")
	}
	serverName, err := resolveDeployScriptServer(c, form.ServerID)
	if err != nil {
		return 0, err
	}
	script := model.DeployScript{Common: model.Common{UserID: getUid(c)}, Name: form.Name, Content: form.Content, Description: form.Description, ServerID: form.ServerID, ServerName: serverName}
	if err := singleton.DB.Create(&script).Error; err != nil {
		return 0, newGormError("%v", err)
	}
	return script.ID, nil
}

func updateDeployScript(c *gin.Context) (any, error) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		return nil, err
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, (1<<20)+(64<<10))
	var form model.DeployScriptForm
	if err := c.ShouldBindJSON(&form); err != nil {
		return nil, err
	}
	if len(form.Content) > 1<<20 {
		return nil, errors.New("script content must not exceed 1 MiB")
	}
	var script model.DeployScript
	if err := singleton.DB.First(&script, id).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if !script.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	serverName, err := resolveDeployScriptServer(c, form.ServerID)
	if err != nil {
		return nil, err
	}
	script.Name, script.Content, script.Description, script.ServerID, script.ServerName = form.Name, form.Content, form.Description, form.ServerID, serverName
	if err := singleton.DB.Save(&script).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	return nil, nil
}

func batchDeleteDeployScripts(c *gin.Context) (any, error) {
	var ids []uint64
	if err := c.ShouldBindJSON(&ids); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return nil, nil
	}
	var scripts []*model.DeployScript
	if err := singleton.DB.Find(&scripts, ids).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if len(scripts) != len(ids) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	for _, script := range scripts {
		if !script.HasPermission(c) {
			return nil, singleton.Localizer.ErrorT("permission denied")
		}
		if script.ServerID != 0 {
			if token := APITokenFromContext(c); token != nil && !token.CanAccessServer(script.ServerID) {
				return nil, singleton.Localizer.ErrorT("permission denied")
			}
		}
	}
	if err := singleton.DB.Unscoped().Delete(&model.DeployScript{}, "id IN ?", ids).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	return nil, nil
}

func resolveDeployScriptServer(c *gin.Context, serverID uint64) (string, error) {
	if serverID == 0 {
		return "", nil
	}
	servers, err := resolveDeployServers(c, []uint64{serverID})
	if err != nil {
		return "", err
	}
	return servers[0].Name, nil
}
