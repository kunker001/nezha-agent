package controller

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func listAIModels(c *gin.Context) ([]model.AIModelView, error) {
	var rows []model.AIModel
	if err := singleton.DB.Order("id DESC").Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	out := make([]model.AIModelView, 0, len(rows))
	for i := range rows {
		out = append(out, rows[i].ToView())
	}
	return out, nil
}

func createAIModel(c *gin.Context) (*model.AIModelView, error) {
	var req model.AIModelCreateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		return nil, err
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Model = strings.TrimSpace(req.Model)
	req.APIKey = strings.TrimSpace(req.APIKey)
	if req.Name == "" {
		return nil, errors.New("name required")
	}
	provider, ok := model.NormalizeAIProvider(req.Provider)
	if !ok {
		return nil, errors.New("unknown provider: " + req.Provider)
	}
	baseURL := strings.TrimSpace(req.BaseURL)
	if baseURL == "" {
		baseURL = defaultAIBaseURL(provider)
	}
	if baseURL == "" {
		return nil, errors.New("base_url required")
	}
	if req.Model == "" {
		return nil, errors.New("model required")
	}
	if req.APIKey == "" {
		return nil, errors.New("api_key required")
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	ciphertext, err := encryptAIAPIKey(singleton.Conf.JWTSecretKey, req.APIKey)
	if err != nil {
		return nil, err
	}
	row := model.AIModel{
		Common:           model.Common{UserID: getUid(c)},
		Name:             req.Name,
		Provider:         provider,
		BaseURL:          baseURL,
		Model:            req.Model,
		APIKeyCiphertext: ciphertext,
		APIKeyHint:       model.AIKeyHint(req.APIKey),
		Enabled:          enabled,
	}
	if err := singleton.DB.Create(&row).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	view := row.ToView()
	return &view, nil
}

func updateAIModel(c *gin.Context) (*model.AIModelView, error) {
	var row model.AIModel
	if err := singleton.DB.First(&row, c.Param("id")).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	var req model.AIModelUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		return nil, err
	}
	if req.Name != nil {
		row.Name = strings.TrimSpace(*req.Name)
	}
	if req.Provider != nil {
		provider, ok := model.NormalizeAIProvider(*req.Provider)
		if !ok {
			return nil, errors.New("unknown provider: " + *req.Provider)
		}
		row.Provider = provider
		if row.BaseURL == "" {
			row.BaseURL = defaultAIBaseURL(provider)
		}
	}
	if req.BaseURL != nil {
		row.BaseURL = strings.TrimSpace(*req.BaseURL)
	}
	if req.Model != nil {
		row.Model = strings.TrimSpace(*req.Model)
	}
	if req.APIKey != nil {
		key := strings.TrimSpace(*req.APIKey)
		if key == "" {
			return nil, errors.New("api_key required")
		}
		ciphertext, err := encryptAIAPIKey(singleton.Conf.JWTSecretKey, key)
		if err != nil {
			return nil, err
		}
		row.APIKeyCiphertext = ciphertext
		row.APIKeyHint = model.AIKeyHint(key)
	}
	if req.Enabled != nil {
		row.Enabled = *req.Enabled
	}
	if row.Name == "" || row.BaseURL == "" || row.Model == "" {
		return nil, errors.New("name, base_url and model are required")
	}
	if err := singleton.DB.Save(&row).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	view := row.ToView()
	return &view, nil
}

func deleteAIModel(c *gin.Context) (any, error) {
	res := singleton.DB.Delete(&model.AIModel{}, c.Param("id"))
	if res.Error != nil {
		return nil, newGormError("%v", res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, errors.New("not found")
	}
	return nil, nil
}
