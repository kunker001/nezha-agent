package controller

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/nezhahq/nezha/model"
)

type openAIChatRequest struct {
	Model      string          `json:"model"`
	Messages   []openAIMessage `json:"messages"`
	Tools      []openAITool    `json:"tools,omitempty"`
	ToolChoice string          `json:"tool_choice,omitempty"`
	Stream     bool            `json:"stream,omitempty"`
	MaxTokens  int             `json:"max_tokens,omitempty"`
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
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, classifyAIProviderError(resp.StatusCode, string(snippet), c.apiKey)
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
		if aiBodyLooksLikeHTML(string(body)) {
			return nil, fmt.Errorf("provider returned an HTML page instead of JSON (check base_url or reverse proxy configuration)")
		}
		return nil, err
	}
	if len(out.Choices) == 0 {
		return nil, fmt.Errorf("provider returned no choices")
	}
	return &out, nil
}

type openAIStreamChunk struct {
	ID      string               `json:"id"`
	Choices []openAIStreamChoice `json:"choices"`
}

type openAIStreamChoice struct {
	Delta openAIStreamDelta `json:"delta"`
}

type openAIStreamDelta struct {
	Role             string                  `json:"role,omitempty"`
	Content          string                  `json:"content,omitempty"`
	ReasoningContent string                  `json:"reasoning_content,omitempty"`
	Reasoning        string                  `json:"reasoning,omitempty"`
	ToolCalls        []openAIStreamToolCall  `json:"tool_calls,omitempty"`
}

type openAIStreamToolCall struct {
	Index    int                `json:"index"`
	ID       string             `json:"id,omitempty"`
	Type     string             `json:"type,omitempty"`
	Function openAIToolCallFunc `json:"function"`
}

// chatStream sends a streaming OpenAI-compatible chat completion request and
// invokes onDelta as content/reasoning chunks arrive. If the upstream provider
// returns a standard JSON response instead of SSE, it falls back cleanly.
func (c *openAICompatibleClient) chatStream(
	ctx context.Context,
	payload openAIChatRequest,
	onDelta func(contentDelta, reasoningDelta string),
) (*openAIChatResponse, error) {
	payload.Stream = true
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		snippet, _ := io.ReadAll(io.LimitReader(resp.Body, 1024))
		return nil, classifyAIProviderError(resp.StatusCode, string(snippet), c.apiKey)
	}

	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if !strings.Contains(contentType, "text/event-stream") {
		raw, err := io.ReadAll(io.LimitReader(resp.Body, maxAIProviderResponseBytes+1))
		if err != nil {
			return nil, err
		}
		if len(raw) > maxAIProviderResponseBytes {
			return nil, fmt.Errorf("provider response exceeds %d byte limit", maxAIProviderResponseBytes)
		}
		var out openAIChatResponse
		if err := json.Unmarshal(raw, &out); err != nil {
			if aiBodyLooksLikeHTML(string(raw)) {
				return nil, fmt.Errorf("provider returned an HTML page instead of JSON (check base_url or reverse proxy configuration)")
			}
			return nil, err
		}
		if len(out.Choices) == 0 {
			return nil, fmt.Errorf("provider returned no choices")
		}
		if onDelta != nil {
			msg := out.Choices[0].Message
			if msg.Content != "" || msg.ReasoningContent != "" {
				onDelta(msg.Content, msg.ReasoningContent)
			}
		}
		return &out, nil
	}

	reader := bufio.NewReader(io.LimitReader(resp.Body, maxAIProviderResponseBytes))
	var (
		responseID       string
		contentBuf       strings.Builder
		reasoningBuf     strings.Builder
		toolCallByIndex  = make(map[int]*openAIToolCall)
		sawAnyChunk      bool
	)
	for {
		line, readErr := reader.ReadString('\n')
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "data:") {
			data := strings.TrimSpace(strings.TrimPrefix(trimmed, "data:"))
			if data == "[DONE]" {
				break
			}
			if data != "" {
				var chunk openAIStreamChunk
				if err := json.Unmarshal([]byte(data), &chunk); err == nil {
					sawAnyChunk = true
					if responseID == "" && chunk.ID != "" {
						responseID = chunk.ID
					}
					if len(chunk.Choices) > 0 {
						delta := chunk.Choices[0].Delta
						reasoningDelta := delta.ReasoningContent
						if reasoningDelta == "" {
							reasoningDelta = delta.Reasoning
						}
						if delta.Content != "" {
							contentBuf.WriteString(delta.Content)
						}
						if reasoningDelta != "" {
							reasoningBuf.WriteString(reasoningDelta)
						}
						if onDelta != nil && (delta.Content != "" || reasoningDelta != "") {
							onDelta(delta.Content, reasoningDelta)
						}
						for _, tc := range delta.ToolCalls {
							acc, ok := toolCallByIndex[tc.Index]
							if !ok {
								acc = &openAIToolCall{Type: "function"}
								toolCallByIndex[tc.Index] = acc
							}
							if tc.ID != "" {
								acc.ID = tc.ID
							}
							if tc.Type != "" {
								acc.Type = tc.Type
							}
							if tc.Function.Name != "" {
								acc.Function.Name += tc.Function.Name
							}
							if tc.Function.Arguments != "" {
								acc.Function.Arguments += tc.Function.Arguments
							}
						}
					}
				}
			}
		}
		if readErr != nil {
			if readErr == io.EOF {
				break
			}
			return nil, readErr
		}
	}

	if !sawAnyChunk {
		return nil, fmt.Errorf("provider returned no choices")
	}

	indices := make([]int, 0, len(toolCallByIndex))
	for idx := range toolCallByIndex {
		indices = append(indices, idx)
	}
	sort.Ints(indices)
	toolCalls := make([]openAIToolCall, 0, len(indices))
	for _, idx := range indices {
		toolCalls = append(toolCalls, *toolCallByIndex[idx])
	}

	return &openAIChatResponse{
		ID: responseID,
		Choices: []openAIChoice{{
			Message: openAIMessage{
				Role:             "assistant",
				Content:          contentBuf.String(),
				ReasoningContent: reasoningBuf.String(),
				ToolCalls:        toolCalls,
			},
		}},
	}, nil
}

func aiBodyLooksLikeHTML(body string) bool {
	lower := strings.ToLower(strings.TrimSpace(body))
	if len(lower) > 300 {
		lower = lower[:300]
	}
	return strings.HasPrefix(lower, "<!doctype html") ||
		strings.HasPrefix(lower, "<html") ||
		strings.Contains(lower, "<html") ||
		strings.Contains(lower, "<!doctype html")
}

// classifyAIProviderError maps HTTP error responses to actionable, sanitized
// diagnostics (inspired by Netcatty's errorClassifier).
func classifyAIProviderError(statusCode int, snippet, apiKey string) error {
	clean := strings.TrimSpace(snippet)
	if apiKey != "" {
		clean = strings.ReplaceAll(clean, apiKey, "[redacted]")
	}
	clean = redactAISecrets(clean)
	if aiBodyLooksLikeHTML(clean) {
		clean = "upstream returned an HTML error page (check base_url or reverse proxy)"
	}
	if len(clean) > 400 {
		clean = strings.ToValidUTF8(clean[:400], "") + "..."
	}
	var hint string
	switch statusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		hint = " (authentication failed: verify API key and model permissions)"
	case http.StatusRequestEntityTooLarge:
		hint = " (request payload too large: start a new conversation or reduce scope)"
	case http.StatusTooManyRequests:
		hint = " (rate limit or quota exceeded: retry shortly)"
	case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		hint = " (upstream provider temporarily unavailable)"
	}
	return fmt.Errorf("provider request failed: status %d: %s%s", statusCode, clean, hint)
}

var (
	aiSecretPrivateKeyRe = regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`)
	aiSecretBearerRe     = regexp.MustCompile(`(?i)\b(authorization:\s*bearer\s+)[^\s"']+`)
	aiSecretTokenRe      = regexp.MustCompile(`\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b`)
)

// redactAISecrets scrubs common credentials from tool outputs and provider
// error snippets before they leave the dashboard (inspired by Netcatty's
// modelSecretRedaction).
func redactAISecrets(input string) string {
	if input == "" {
		return ""
	}
	out := aiSecretPrivateKeyRe.ReplaceAllString(input, "[REDACTED PRIVATE KEY]")
	out = aiSecretBearerRe.ReplaceAllString(out, "${1}[REDACTED]")
	out = aiSecretTokenRe.ReplaceAllString(out, "[REDACTED_TOKEN]")
	return out
}
