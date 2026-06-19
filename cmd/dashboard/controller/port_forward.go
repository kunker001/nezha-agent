package controller

import (
	"slices"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/jinzhu/copier"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

// List Port Forwards
// @Summary List port forwards
// @Schemes
// @Description List port forwards
// @Security BearerAuth
// @Tags auth required
// @Param id query uint false "Resource ID"
// @Produce json
// @Success 200 {object} model.CommonResponse[[]model.PortForward]
// @Router /port-forward [get]
func listPortForward(c *gin.Context) ([]*model.PortForward, error) {
	var pf []*model.PortForward

	slist := singleton.PortForwardShared.GetSortedList()

	if err := copier.Copy(&pf, &slist); err != nil {
		return nil, err
	}

	return pf, nil
}

// Add Port Forward rule
// @Summary Add Port Forward rule
// @Security BearerAuth
// @Schemes
// @Description Add Port Forward rule
// @Tags auth required
// @Accept json
// @param request body model.PortForwardForm true "Port Forward Request"
// @Produce json
// @Success 200 {object} model.CommonResponse[uint64]
// @Router /port-forward [post]
func createPortForward(c *gin.Context) (uint64, error) {
	var pff model.PortForwardForm
	var pf model.PortForward

	if err := c.ShouldBindJSON(&pff); err != nil {
		return 0, err
	}

	if pff.ServerID == 0 {
		return 0, singleton.Localizer.ErrorT("have invalid server id")
	}
	server, ok := singleton.ServerShared.Get(pff.ServerID)
	if !ok {
		return 0, singleton.Localizer.ErrorT("have invalid server id")
	}
	if !server.HasPermission(c) {
		return 0, singleton.Localizer.ErrorT("permission denied")
	}

	uid := getUid(c)

	pf.UserID = uid
	pf.Enabled = pff.Enabled
	pf.Name = pff.Name
	pf.ListenPort = pff.ListenPort
	pf.TargetHost = pff.TargetHost
	pf.ServerID = pff.ServerID

	if err := singleton.DB.Create(&pf).Error; err != nil {
		return 0, newGormError("%v", err)
	}

	singleton.PortForwardShared.Update(&pf)
	return pf.ID, nil
}

// Edit Port Forward rule
// @Summary Edit Port Forward rule
// @Security BearerAuth
// @Schemes
// @Description Edit Port Forward rule
// @Tags auth required
// @Accept json
// @param id path uint true "Profile ID"
// @param request body model.PortForwardForm true "Port Forward Request"
// @Produce json
// @Success 200 {object} model.CommonResponse[any]
// @Router /port-forward/{id} [patch]
func updatePortForward(c *gin.Context) (any, error) {
	idStr := c.Param("id")

	id, err := strconv.ParseUint(idStr, 10, 64)
	if err != nil {
		return nil, err
	}

	var pff model.PortForwardForm
	if err := c.ShouldBindJSON(&pff); err != nil {
		return nil, err
	}

	if pff.ServerID == 0 {
		return nil, singleton.Localizer.ErrorT("have invalid server id")
	}
	server, ok := singleton.ServerShared.Get(pff.ServerID)
	if !ok {
		return nil, singleton.Localizer.ErrorT("have invalid server id")
	}
	if !server.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	var pf model.PortForward
	if err = singleton.DB.First(&pf, id).Error; err != nil {
		return nil, singleton.Localizer.ErrorT("profile id %d does not exist", id)
	}

	if !pf.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	pf.Enabled = pff.Enabled
	pf.Name = pff.Name
	pf.ListenPort = pff.ListenPort
	pf.TargetHost = pff.TargetHost
	pf.ServerID = pff.ServerID

	if err := singleton.DB.Save(&pf).Error; err != nil {
		return 0, newGormError("%v", err)
	}

	singleton.PortForwardShared.Update(&pf)
	return nil, nil
}

// Batch delete Port Forward configurations
// @Summary Batch delete Port Forward configurations
// @Security BearerAuth
// @Schemes
// @Description Batch delete Port Forward configurations
// @Tags auth required
// @Accept json
// @param request body []uint64 true "id list"
// @Produce json
// @Success 200 {object} model.CommonResponse[any]
// @Router /batch-delete/port-forward [post]
func batchDeletePortForward(c *gin.Context) (any, error) {
	var ids []uint64
	if err := c.ShouldBindJSON(&ids); err != nil {
		return nil, err
	}

	if !singleton.PortForwardShared.CheckPermission(c, slices.Values(ids)) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}

	if err := singleton.DB.Unscoped().Delete(&model.PortForward{}, "id in (?)", ids).Error; err != nil {
		return nil, newGormError("%v", err)
	}

	singleton.PortForwardShared.Delete(ids)
	return nil, nil
}
