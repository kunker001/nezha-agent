package model

import "testing"

func TestAIModelToViewRedactsAPIKey(t *testing.T) {
	m := AIModel{
		Common:           Common{ID: 7, UserID: 100},
		Name:             "DeepSeek Ops",
		Provider:         AIProviderDeepSeek,
		BaseURL:          "https://api.deepseek.com",
		Model:            "deepseek-v4-flash",
		APIKeyCiphertext: "ciphertext",
		APIKeyHint:       "sk-...1234",
		Enabled:          true,
	}

	view := m.ToView()

	if view.ID != 7 || view.UserID != 100 {
		t.Fatalf("unexpected ids in view: %+v", view)
	}
	if view.APIKeyHint != "sk-...1234" {
		t.Fatalf("expected API key hint, got %q", view.APIKeyHint)
	}
	if view.Provider != AIProviderDeepSeek || view.BaseURL != "https://api.deepseek.com" {
		t.Fatalf("unexpected provider fields: %+v", view)
	}
}

func TestAIKeyHint(t *testing.T) {
	tests := []struct {
		name string
		key  string
		want string
	}{
		{name: "empty", key: "", want: ""},
		{name: "short", key: "abcd", want: "****"},
		{name: "long", key: "sk-abcdefghijklmnopqrstuvwxyz", want: "sk-...wxyz"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := AIKeyHint(tt.key); got != tt.want {
				t.Fatalf("AIKeyHint(%q) = %q, want %q", tt.key, got, tt.want)
			}
		})
	}
}

func TestNormalizeAIProvider(t *testing.T) {
	tests := []struct {
		in       string
		want     string
		wantBool bool
	}{
		{in: "deepseek", want: AIProviderDeepSeek, wantBool: true},
		{in: "OpenAI", want: AIProviderOpenAI, wantBool: true},
		{in: " custom ", want: AIProviderCustom, wantBool: true},
		{in: "bad", want: "", wantBool: false},
	}

	for _, tt := range tests {
		got, ok := NormalizeAIProvider(tt.in)
		if got != tt.want || ok != tt.wantBool {
			t.Fatalf("NormalizeAIProvider(%q) = %q,%v want %q,%v", tt.in, got, ok, tt.want, tt.wantBool)
		}
	}
}
