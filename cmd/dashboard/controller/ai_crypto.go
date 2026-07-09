package controller

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
	"strings"
)

const aiKeyCipherPrefix = "v1:"

func encryptAIAPIKey(secret, plaintext string) (string, error) {
	if secret == "" {
		return "", errors.New("encryption secret required")
	}
	if plaintext == "" {
		return "", errors.New("api key required")
	}
	key := sha256.Sum256([]byte(secret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return aiKeyCipherPrefix + base64.RawStdEncoding.EncodeToString(sealed), nil
}

func decryptAIAPIKey(secret, ciphertext string) (string, error) {
	if secret == "" {
		return "", errors.New("encryption secret required")
	}
	if ciphertext == "" {
		return "", errors.New("api key ciphertext required")
	}
	if !strings.HasPrefix(ciphertext, aiKeyCipherPrefix) {
		return "", errors.New("unsupported api key ciphertext")
	}
	raw, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(ciphertext, aiKeyCipherPrefix))
	if err != nil {
		return "", err
	}
	key := sha256.Sum256([]byte(secret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("invalid api key ciphertext")
	}
	nonce := raw[:gcm.NonceSize()]
	body := raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, body, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}
