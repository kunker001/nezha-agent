# AI Ops Model Design

Date: 2026-07-08

## Goal

Add a built-in AI operations assistant to the dashboard. Administrators can add large-model providers, including DeepSeek and OpenAI-compatible providers, and authenticated dashboard users can ask the selected model to inspect servers and run non-interactive commands through the existing Nezha agent path.

The first version is an MVP focused on safe command execution and model configuration. It does not replace the existing MCP endpoint; it reuses the same server tool behavior internally.

## Scope

In scope:

- Store AI model profiles for OpenAI-compatible providers.
- Provide DeepSeek as a first-class provider preset.
- Let a user start a chat request against a configured model.
- Expose server inventory, server detail, and command execution as model tools.
- Reuse existing authorization, server whitelist checks, agent capability checks, command timeout behavior, and audit logging where possible.
- Persist chat messages and tool-call records for traceability.

Out of scope for the first version:

- Streaming responses.
- Multi-user shared conversation rooms.
- Scheduled autonomous tasks.
- Long-running background command orchestration beyond the existing `server.exec` semantics.
- A separate DeepSeek protocol implementation. DeepSeek is handled through the OpenAI-compatible chat completions shape.
- Browser automation or file manager tools.

## Existing Context

The repository already contains a secure MCP implementation:

- `/mcp` endpoint with PAT-only authentication.
- Tool registry and JSON-RPC handling in `cmd/dashboard/controller/mcp.go`.
- Existing tools:
  - `server.list`
  - `server.get`
  - `server.exec`
- Scope and server whitelist enforcement through `model.APIToken` and `requireServerAccess`.
- Agent RPC command execution through `rpc.CallAgent` and `model.TaskTypeExec`.
- MCP audit records in `model.MCPAuditLog`.
- Global MCP kill switch through `Config.EnableMCP`.

The built-in AI assistant should not require PATs for dashboard users. It will use JWT-authenticated dashboard requests and enforce the same user/server permission model directly.

## Provider Model

Add a new `model.AIModel` table:

- `ID uint64`
- `UserID uint64`
- `Name string`
- `Provider string`
- `BaseURL string`
- `Model string`
- `APIKeyCiphertext string`
- `APIKeyHint string`
- `Enabled bool`
- `CreatedAt time.Time`
- `UpdatedAt time.Time`

Provider values:

- `openai`
- `deepseek`
- `custom`

DeepSeek preset:

- default `BaseURL`: `https://api.deepseek.com`
- request path: `/chat/completions`
- recommended model options: `deepseek-v4-flash`, `deepseek-v4-pro`

OpenAI-compatible profiles use:

- `POST {base_url}/chat/completions`
- `Authorization: Bearer {api_key}`
- OpenAI-compatible `messages`, `tools`, and `tool_choice`

API keys must never be returned in list/detail responses. Responses include only `api_key_hint`, such as the last 4 visible characters.

## Conversation Model

Add `model.AIConversation`:

- `ID uint64`
- `UserID uint64`
- `ModelID uint64`
- `Title string`
- `CreatedAt time.Time`
- `UpdatedAt time.Time`

Add `model.AIMessage`:

- `ID uint64`
- `ConversationID uint64`
- `Role string`
- `Content string`
- `ToolName string`
- `ToolCallID string`
- `ToolArgsJSON string`
- `ToolResultJSON string`
- `CreatedAt time.Time`

Roles:

- `system`
- `user`
- `assistant`
- `tool`

The MVP may create a new conversation per `/ai/chat` request if no `conversation_id` is provided.

## REST API

All routes live under `/api/v1` and use existing JWT/PAT middleware behavior, with explicit PAT restrictions where needed.

Model management routes:

- `GET /ai/models`
- `POST /ai/models`
- `PATCH /ai/models/:id`
- `DELETE /ai/models/:id`

Only administrators can create, update, or delete model profiles. Listing can be admin-only for MVP to avoid leaking provider metadata to non-admin users.

Chat route:

- `POST /ai/chat`

Request:

```json
{
  "model_id": 1,
  "conversation_id": 10,
  "message": "Check whether nginx is running on server 2",
  "server_ids": [2],
  "max_tool_rounds": 4
}
```

Response:

```json
{
  "conversation_id": 10,
  "answer": "nginx is active on server 2.",
  "tool_calls": [
    {
      "name": "server.exec",
      "arguments": {
        "server_id": 2,
        "cmd": "systemctl",
        "args": ["is-active", "nginx"]
      },
      "result": {
        "exit_code": 0,
        "stdout": "active\n",
        "stderr": ""
      }
    }
  ]
}
```

For MVP, `POST /ai/chat` requires JWT and rejects PAT callers. This avoids letting one machine credential become an autonomous model operator. PAT support can be designed separately later.

## Built-In Tools

The AI assistant exposes a small internal tool set:

- `server.list`: list servers visible to the current user, optionally restricted by request `server_ids`.
- `server.get`: get a server snapshot after permission checks.
- `server.exec`: run a non-interactive command on one allowed server.

The tool schemas should match the existing MCP schemas closely so behavior stays predictable. `server.exec` must preserve:

- no PTY
- default timeout 30 seconds
- maximum timeout 300 seconds
- bounded stdout/stderr
- existing agent-side command execution disable behavior
- existing process-tree cleanup behavior

The implementation should share common command execution logic with `handleServerExec` where practical. If the MCP handler shape is too coupled to PAT context, extract a lower-level helper that accepts an explicit user context and server access policy.

## Tool-Calling Loop

The chat controller:

1. Loads and validates the selected enabled model.
2. Builds a system prompt explaining that tool calls are required before claiming command results.
3. Sends messages and tool definitions to the provider.
4. If the provider returns tool calls, validates each tool name and arguments.
5. Executes allowed tools with the current dashboard user permissions.
6. Appends tool result messages.
7. Repeats until the model returns a final assistant message or `max_tool_rounds` is reached.

Default `max_tool_rounds` is 4. Hard maximum is 8.

If the round limit is reached, return a partial response that clearly says the operation stopped because the tool-call round limit was reached.

## Security

Security is the central design constraint.

- Model management is admin-only.
- Chat requests require a logged-in dashboard user.
- PAT callers are rejected for `/ai/chat` in MVP.
- The assistant can only operate on servers the current user can access.
- Optional request `server_ids` narrows the allowed set; it never expands access.
- Tool calls with missing, zero, or disallowed `server_id` are rejected before agent RPC.
- `server.exec` uses the same command limits as the MCP tool.
- API keys are stored encrypted or otherwise protected at rest. If an existing secret management helper is unavailable, add a small local encryption helper based on the dashboard JWT secret or agent secret, with tests.
- API keys are write-only through REST responses.
- Tool calls and outcomes are persisted for auditability.
- Provider errors must not leak API keys or authorization headers.

The existing MCP kill switch controls the external MCP endpoint. The built-in AI assistant should get a separate config flag, such as `enable_ai_ops`, so administrators can disable it independently.

## Error Handling

User-facing errors should be explicit and bounded:

- disabled AI operations: `AI ops is disabled`
- model not found or disabled
- provider request failed
- model returned invalid tool arguments
- permission denied on server
- agent offline
- agent timeout
- command execution disabled on agent
- tool round limit reached

Provider HTTP errors should include status code and a short response snippet, but never headers or API keys.

## Testing

Use TDD for implementation.

Backend tests:

- model creation rejects missing name/provider/base URL/model/API key
- model list/detail never returns raw API keys
- DeepSeek provider preset fills the expected base URL
- `/ai/chat` rejects PAT callers
- `/ai/chat` rejects disabled model
- tool loop executes `server.exec` only after server permission passes
- disallowed `server_id` is rejected before RPC
- tool round limit stops runaway tool loops
- provider error is sanitized
- chat messages and tool results are persisted

Provider client tests should use a local `httptest.Server` rather than real provider calls.

## Implementation Notes

Prefer adding focused files:

- `model/ai_model.go`
- `model/ai_conversation.go`
- `cmd/dashboard/controller/ai_model.go`
- `cmd/dashboard/controller/ai_chat.go`
- `cmd/dashboard/controller/ai_provider.go`
- `cmd/dashboard/controller/ai_tools.go`

The provider client should use Go's standard `net/http` and minimal structs. Avoid adding a large SDK dependency for this MVP.

## Open Questions Resolved

- DeepSeek is included in MVP.
- DeepSeek is implemented through the OpenAI-compatible path, with a provider preset.
- Built-in AI chat is the priority over external MCP client integration.

## Implementation Status

Implemented in the backend MVP with admin model management, DeepSeek/OpenAI-compatible provider calls, JWT-only chat, internal server tools, command execution guardrails, and persisted conversation/tool records.
