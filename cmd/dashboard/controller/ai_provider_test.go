package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
)

func TestAIProviderDeepSeekDefaultBaseURL(t *testing.T) {
	got := defaultAIBaseURL(model.AIProviderDeepSeek)
	require.Equal(t, "https://api.deepseek.com", got)
}

func TestOpenAICompatibleClientSendsChatCompletion(t *testing.T) {
	var gotAuth string
	var gotPath string
	var gotBody openAIChatRequest
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		require.NoError(t, json.NewDecoder(r.Body).Decode(&gotBody))
		_ = json.NewEncoder(w).Encode(openAIChatResponse{
			ID: "chatcmpl-test",
			Choices: []openAIChoice{{
				Message: openAIMessage{Role: "assistant", Content: "done"},
			}},
		})
	}))
	defer ts.Close()

	client := newOpenAICompatibleClient(ts.URL, "sk-test", http.DefaultClient)
	res, err := client.chat(t.Context(), openAIChatRequest{
		Model: "deepseek-v4-flash",
		Messages: []openAIMessage{
			{Role: "user", Content: "hello"},
		},
	})

	require.NoError(t, err)
	require.Equal(t, "Bearer sk-test", gotAuth)
	require.Equal(t, "/chat/completions", gotPath)
	require.Equal(t, "deepseek-v4-flash", gotBody.Model)
	require.Equal(t, "done", res.Choices[0].Message.Content)
}

func TestOpenAICompatibleClientSanitizesProviderErrors(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, `bad key sk-secret-value`, http.StatusUnauthorized)
	}))
	defer ts.Close()

	client := newOpenAICompatibleClient(ts.URL, "sk-secret-value", http.DefaultClient)
	_, err := client.chat(t.Context(), openAIChatRequest{Model: "m", Messages: []openAIMessage{{Role: "user", Content: "x"}}})

	require.Error(t, err)
	require.Contains(t, err.Error(), "provider request failed: status 401")
	require.NotContains(t, err.Error(), "sk-secret-value")
}

func TestOpenAICompatibleClientRejectsOversizedResponse(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", strconv.Itoa(maxAIProviderResponseBytes+1))
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	client := newOpenAICompatibleClient(ts.URL, "sk-test", http.DefaultClient)
	_, err := client.chat(t.Context(), openAIChatRequest{Model: "m", Messages: []openAIMessage{{Role: "user", Content: "x"}}})

	require.Error(t, err)
	require.Contains(t, err.Error(), "provider response exceeds")
}

func TestOpenAICompatibleClientStreamsDeltasAndToolCalls(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("data: {\"id\":\"cmpl-1\",\"choices\":[{\"delta\":{\"reasoning_content\":\"checking \"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"id\":\"cmpl-1\",\"choices\":[{\"delta\":{\"reasoning_content\":\"disk\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"id\":\"cmpl-1\",\"choices\":[{\"delta\":{\"content\":\"All \"}}]}\n\n"))
		_, _ = w.Write([]byte("data: {\"id\":\"cmpl-1\",\"choices\":[{\"delta\":{\"content\":\"good.\"}}]}\n\n"))
		_, _ = w.Write([]byte("data: [DONE]\n\n"))
	}))
	defer ts.Close()

	client := newOpenAICompatibleClient(ts.URL, "sk-test", http.DefaultClient)
	var gotContent, gotReasoning string
	res, err := client.chatStream(t.Context(), openAIChatRequest{
		Model:    "deepseek-reasoner",
		Messages: []openAIMessage{{Role: "user", Content: "status"}},
	}, func(contentDelta, reasoningDelta string) {
		gotContent += contentDelta
		gotReasoning += reasoningDelta
	})
	require.NoError(t, err)
	require.Equal(t, "All good.", gotContent)
	require.Equal(t, "checking disk", gotReasoning)
	require.Equal(t, "All good.", res.Choices[0].Message.Content)
	require.Equal(t, "checking disk", res.Choices[0].Message.ReasoningContent)
}

func TestRedactAISecretsScrubsCredentials(t *testing.T) {
	raw := "Authorization: Bearer supersecret123\nkey=sk-1234567890abcdef1234\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"
	redacted := redactAISecrets(raw)
	require.NotContains(t, redacted, "supersecret123")
	require.NotContains(t, redacted, "sk-1234567890abcdef1234")
	require.NotContains(t, redacted, "\nabc\n")
	require.Contains(t, redacted, "[REDACTED PRIVATE KEY]")
}
