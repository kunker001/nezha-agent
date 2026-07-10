# AI Ops API

The built-in AI Ops backend lets an administrator configure an OpenAI-compatible model provider, then lets logged-in dashboard users ask the model to inspect servers and run bounded non-interactive commands.

## Enable

AI Ops is disabled by default. Enable it through the admin setting payload:

```bash
curl -X PATCH "$DASHBOARD/api/v1/setting" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $JWT" \
  -d '{"enable_ai_ops":true}'
```

The setting is independent from `enable_mcp`.

## Add DeepSeek

Only administrators can manage model profiles.

```bash
curl -X POST "$DASHBOARD/api/v1/ai/models" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $JWT" \
  -d '{
    "name": "DeepSeek Ops",
    "provider": "deepseek",
    "model": "deepseek-v4-flash",
    "api_key": "sk-..."
  }'
```

For `provider=deepseek`, the backend fills `base_url` with `https://api.deepseek.com` when omitted.

API keys are encrypted at rest and are never returned by list/update responses. Responses include only `api_key_hint`.

## Chat

`/api/v1/ai/chat` requires a logged-in dashboard user and rejects PAT callers. This is intentional: a machine credential should not become an autonomous model operator.

```bash
curl -X POST "$DASHBOARD/api/v1/ai/chat" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $JWT" \
  -d '{
    "model_id": 1,
    "message": "Check whether nginx is running on server 7",
    "server_ids": [7],
    "max_tool_rounds": 4,
    "permission_mode": "confirm"
  }'
```

The assistant receives a bounded snapshot of the servers visible in the current request scope. It uses the newest conversation context, including assistant tool calls and their matching tool results, so follow-up questions can refer to earlier diagnostics without inventing state.

### Streaming lifecycle events

`POST /api/v1/ai/chat/stream` accepts the same JSON body as `/api/v1/ai/chat` and returns `text/event-stream`. It emits operation lifecycle events without changing the persistence, approval, permission, or conversation-lease semantics of the JSON endpoint.

Events are emitted in execution order:

- `stream.open`
- `conversation.started`
- `provider.started` / `provider.completed`
- `tool.started` / `tool.completed`
- `approval.required` when confirm mode pauses
- `assistant.completed`
- `done`, containing the final chat response
- `error`, containing a bounded error message

SSE heartbeats are sent every 15 seconds to prevent idle reverse-proxy timeouts. Closing the stream cancels the provider request or agent RPC through the request context. These are lifecycle events; provider token-delta streaming is not required from OpenAI-compatible providers.

The current operation can also be inspected or cancelled from another dashboard request:

```text
GET  /api/v1/ai/conversations/:id/operation
POST /api/v1/ai/conversations/:id/cancel
```

`operation` reports whether the database lease is active and whether it belongs to this dashboard process (`cancellable=true`). Cancellation is owner-only and best-effort across replicas: a request routed to a different dashboard process can observe the lease but cannot access the in-memory cancel function.

### Permission modes

`permission_mode` supports three values:

- `observer`: exposes only `server.list` and `server.get`; command execution is unavailable.
- `confirm` (default): the model can propose an exact `server.exec` call, but the chat endpoint does not execute it. The response has `status=approval_required` and returns the proposed arguments for review.
- `auto`: executes valid `server.exec` calls without per-command approval.

A confirm-mode response looks like:

```json
{
  "conversation_id": 12,
  "answer": "Approval required for 1 command(s)...",
  "status": "approval_required",
  "permission_mode": "confirm",
  "tool_calls": [
    {
      "id": "call_1",
      "approval_id": 42,
      "name": "server.exec",
      "arguments": {
        "server_id": 7,
        "cmd": "systemctl",
        "args": ["is-active", "nginx"]
      },
      "status": "approval_required",
      "requires_approval": true
    }
  ]
}
```

The proposed arguments and request server scope are frozen in a durable approval record. After reviewing them, approve the record:

```bash
curl -X POST "$DASHBOARD/api/v1/ai/approvals/42" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $JWT" \
  -d '{
    "approved": true,
    "reason": "read-only service health check"
  }'
```

Use `{"approved":false,"reason":"maintenance freeze"}` to deny it. Each approval can be consumed only once. When every approval from the same assistant response has been resolved, the backend appends the execution/denial results to the conversation and automatically resumes the model. The decision response includes the resumed chat result in `continuation`.

Chat turns and approval continuations take a database-backed conversation lease. This prevents a page retry, another browser tab, or two simultaneous approval requests from running overlapping model turns. The lease is refreshed around provider and tool work and can be recovered after its timeout if the dashboard process exits unexpectedly.

Pending approvals expire after ten minutes. Interrupted `executing` records are recovered after six minutes, which is longer than the maximum command execution window. Expiration and recovery both append a tool result so provider history remains structurally valid.

List approval records after a page reload, optionally filtering by status:

```text
GET /api/v1/ai/conversations/:id/approvals
GET /api/v1/ai/conversations/:id/approvals?status=pending
```

Statuses are `pending`, `executing`, `succeeded`, `failed`, `denied`, and `expired`. A conversation with unresolved approvals rejects new chat messages until those approvals are decided or expire.

`POST /api/v1/ai/exec` remains available as a low-level explicit execution endpoint for dashboard UI actions that are not resuming a model-generated approval.

Available internal tools:

- `server.list`
- `server.get`
- `server.exec`

`server.exec` is non-interactive, has the same timeout and output guardrails as the MCP tool, and still enforces the current user's server permissions. The optional `server_ids` field narrows which servers the model may touch for that request.

In auto mode, independent tool calls returned in the same model response run concurrently with a maximum concurrency of four and a maximum of sixteen tool calls per round. This supports multi-host diagnostics without allowing an unbounded model-generated fan-out.

The AI execution path also blocks a small, non-configurable set of destructive commands, including host power control, filesystem formatting, raw writes to `/dev/*`, fork bombs, recursive forced deletion of a filesystem root, and recursive root permission changes. This is defense in depth; normal dashboard authorization, server scoping, agent capability checks, timeouts, and output limits still apply.

## Conversation history

List the current user's conversations and inspect a conversation's persisted messages:

```text
GET /api/v1/ai/conversations?model_id=1
GET /api/v1/ai/conversations/:id/messages
GET /api/v1/ai/conversations/:id/approvals
```

Both endpoints reject PAT callers and enforce conversation ownership. Provider context is bounded to the newest 80 persisted rows and roughly 96 KiB; an individual message is truncated at 16 KiB when replayed to the provider. Full persisted tool result fields remain available through the conversation messages endpoint for audit and UI display.
