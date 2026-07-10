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
