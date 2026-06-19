package controller

import (
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

// List server connectivity logs
// @Summary List server connectivity logs
// @Security BearerAuth
// @Schemes
// @Description List server connectivity logs
// @Tags admin required
// @Param limit query uint false "Page limit"
// @Param offset query uint false "Page offset"
// @Produce json
// @Success 200 {object} model.PaginatedResponse[[]model.ServerConnectivityLog, model.ServerConnectivityLog]
// @Router /connectivity-log [get]
func listConnectivityLog(c *gin.Context) (*model.Value[[]*model.ServerConnectivityLog], error) {
	limit, err := strconv.Atoi(c.Query("limit"))
	if err != nil || limit < 1 {
		limit = 20
	}

	offset, err := strconv.Atoi(c.Query("offset"))
	if err != nil || offset < 0 {
		offset = 0
	}

	var logs []*model.ServerConnectivityLog
	if err := singleton.DB.Order("id DESC").Limit(limit).Offset(offset).Find(&logs).Error; err != nil {
		return nil, err
	}

	var total int64
	if err := singleton.DB.Model(&model.ServerConnectivityLog{}).Count(&total).Error; err != nil {
		return nil, err
	}

	return &model.Value[[]*model.ServerConnectivityLog]{
		Value: logs,
		Pagination: model.Pagination{
			Offset: offset,
			Limit:  limit,
			Total:  total,
		},
	}, nil
}
