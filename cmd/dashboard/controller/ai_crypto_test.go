package controller

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAIAPIKeyEncryptionRoundTrip(t *testing.T) {
	ciphertext, err := encryptAIAPIKey("jwt-secret", "sk-live-123456")
	require.NoError(t, err)
	require.NotContains(t, ciphertext, "sk-live")

	plaintext, err := decryptAIAPIKey("jwt-secret", ciphertext)
	require.NoError(t, err)
	require.Equal(t, "sk-live-123456", plaintext)
}

func TestAIAPIKeyEncryptionRejectsWrongSecret(t *testing.T) {
	ciphertext, err := encryptAIAPIKey("jwt-secret", strings.Repeat("x", 64))
	require.NoError(t, err)

	_, err = decryptAIAPIKey("other-secret", ciphertext)
	require.Error(t, err)
}

func TestAIAPIKeyEncryptionRejectsEmptyInputs(t *testing.T) {
	_, err := encryptAIAPIKey("", "sk")
	require.Error(t, err)

	_, err = encryptAIAPIKey("secret", "")
	require.Error(t, err)

	_, err = decryptAIAPIKey("secret", "")
	require.Error(t, err)
}
