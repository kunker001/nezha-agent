package controller

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNormalizeAIPermissionModeDefaultsToConfirm(t *testing.T) {
	mode, err := normalizeAIPermissionMode("")
	require.NoError(t, err)
	require.Equal(t, aiPermissionConfirm, mode)

	_, err = normalizeAIPermissionMode("unsafe")
	require.Error(t, err)
}

func TestValidateAIModelToolCallsRejectsMalformedOrOversizedCalls(t *testing.T) {
	require.Error(t, validateAIModelToolCalls([]openAIToolCall{{
		ID: "", Type: "function", Function: openAIToolCallFunc{Name: "server.list", Arguments: `{}`},
	}}))
	require.Error(t, validateAIModelToolCalls([]openAIToolCall{{
		ID: "call-1", Type: "function", Function: openAIToolCallFunc{Name: "server.list", Arguments: `{`},
	}}))
	require.Error(t, validateAIModelToolCalls([]openAIToolCall{
		{ID: "call-1", Type: "function", Function: openAIToolCallFunc{Name: "server.list", Arguments: `{}`}},
		{ID: "call-1", Type: "function", Function: openAIToolCallFunc{Name: "server.get", Arguments: `{"server_id":7}`}},
	}))
	require.Error(t, validateAIModelToolCalls([]openAIToolCall{{
		ID: "call-large", Type: "function", Function: openAIToolCallFunc{Name: "server.exec", Arguments: `"` + strings.Repeat("x", maxAIToolArgumentsBytes) + `"`},
	}}))
	require.Error(t, validateAIModelToolCalls([]openAIToolCall{{
		ID: strings.Repeat("x", maxAIToolCallIDBytes+1), Type: "function", Function: openAIToolCallFunc{Name: "server.list", Arguments: `{}`},
	}}))
	require.Error(t, validateAIModelToolCalls([]openAIToolCall{{
		ID: "call-name", Type: "function", Function: openAIToolCallFunc{Name: strings.Repeat("x", maxAIToolNameBytes+1), Arguments: `{}`},
	}}))
}

func TestObserverModeDoesNotExposeExecTool(t *testing.T) {
	tools := aiToolDefinitionsForMode(aiPermissionObserver)
	for _, tool := range tools {
		require.NotEqual(t, "server.exec", tool.Function.Name)
	}
	require.Len(t, tools, 2)
}

func TestAICommandSafetyPolicy(t *testing.T) {
	safe := []execArgs{
		{Cmd: "echo", Args: []string{"shutdown is a command name"}},
		{Cmd: "rm", Args: []string{"--force", "/"}},
		{Cmd: "rm", Args: []string{"-rf", "/tmp/nezha-test"}},
		{Cmd: "systemctl", Args: []string{"status", "nginx"}},
	}
	for _, args := range safe {
		require.NoError(t, checkAIExecSafety(args), "expected safe: %s %v", args.Cmd, args.Args)
	}

	unsafe := []execArgs{
		{Cmd: "shutdown", Args: []string{"-h", "now"}},
		{Cmd: "mkfs.ext4", Args: []string{"/dev/sda1"}},
		{Cmd: "dd", Args: []string{"if=/dev/zero", "of=/dev/sda"}},
		{Cmd: "rm", Args: []string{"-rf", "/"}},
		{Cmd: "sh", Args: []string{"-c", "rm -r -f /"}},
		{Cmd: "chmod", Args: []string{"-R", "777", "/"}},
		{Cmd: "systemctl", Args: []string{"reboot"}},
		{Cmd: "bash", Args: []string{"-c", ":(){ :|:& };:"}},
	}
	for _, args := range unsafe {
		err := checkAIExecSafety(args)
		require.Error(t, err, "expected blocked: %s %v", args.Cmd, args.Args)
		require.Contains(t, err.Error(), "AI safety policy")
	}
}

func TestAIServerAllowListWithOnlyZeroAllowsNothing(t *testing.T) {
	allowed := newAIServerAllowList([]uint64{0})
	require.NotNil(t, allowed)
	require.False(t, allowed.allows(7))
}

func TestAIOpsSystemPromptContainsScopedHostContext(t *testing.T) {
	cleanup := setupAIChatTest(t)
	defer cleanup()

	c := aiChatCtx(t, 100, map[string]any{"message": "hi"})
	prompt := buildAIOpsSystemPrompt(c, newAIServerAllowList([]uint64{7}), aiPermissionConfirm)

	require.Contains(t, prompt, `"id":7`)
	require.Contains(t, prompt, `"name":"alpha"`)
	require.Contains(t, prompt, "Permission mode: confirm")
	require.True(t, strings.Contains(prompt, "same assistant response"))
}
