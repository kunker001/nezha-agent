package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/nezhahq/nezha/model"
)

type openAIChatRequest struct {
	Model      string          `json:"model"`
	Messages   []openAIMessage `json:"messages"`
	Tools      []openAITool    `json:"tools,omitempty"`
	ToolChoice string          `json:"tool_choice,omitempty"`
}

type openAIMessage struct {
	Role             string           `json:"role"`
	Content          string           `json:"content,omitempty"`
	ReasoningContent string           `json:"reasoning_content,omitempty"`
	ToolCallID       string           `json:"tool_call_id,omitempty"`
	ToolCalls        []openAIToolCall `json:"tool_calls,omitempty"`
}

type openAITool struct {
	Type     string         `json:"type"`
	Function openAIFunction `json:"function"`
}

type openAIFunction struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

type openAIToolCall struct {
	ID       string             `json:"id"`
	Type     string             `json:"type"`
	Function openAIToolCallFunc `json:"function"`
}

type openAIToolCallFunc struct {
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type openAIChatResponse struct {
	ID      string         `json:"id"`
	Choices []openAIChoice `json:"choices"`
}

type openAIChoice struct {
	Message openAIMessage `json:"message"`
}

type openAICompatibleClient struct {
	baseURL    string
	apiKey     string
	httpClient *http.Client
}

const maxAIProviderResponseBytes = 4 << 20

var defaultAIOpsHTTPClient = &http.Client{Timeout: 2 * time.Minute}

func defaultAIBaseURL(provider string) string {
	switch provider {
	case model.AIProviderDeepSeek:
		return "https://api.deepseek.com"
	default:
		return ""
	}
}

func newOpenAICompatibleClient(baseURL, apiKey string, httpClient *http.Client) *openAICompatibleClient {
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	return &openAICompatibleClient{
		baseURL:    strings.TrimRight(baseURL, "/"),
		apiKey:     apiKey,
		httpClient: httpClient,
	}
}

func (c *openAICompatibleClient) chat(ctx context.Context, payload openAIChatRequest) (*openAIChatResponse, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		msg := strings.ReplaceAll(string(snippet), c.apiKey, "[redacted]")
		return nil, fmt.Errorf("provider request failed: status %d: %s", resp.StatusCode, strings.TrimSpace(msg))
	}
	if resp.ContentLength > maxAIProviderResponseBytes {
		return nil, fmt.Errorf("provider response exceeds %d byte limit", maxAIProviderResponseBytes)
	}
	body, err = io.ReadAll(io.LimitReader(resp.Body, maxAIProviderResponseBytes+1))
	if err != nil {
		return nil, err
	}
	if len(body) > maxAIProviderResponseBytes {
		return nil, fmt.Errorf("provider response exceeds %d byte limit", maxAIProviderResponseBytes)
	}
	var out openAIChatResponse
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, err
	}
	if len(out.Choices) == 0 {
		return nil, fmt.Errorf("provider returned no choices")
	}
	return &out, nil
}
