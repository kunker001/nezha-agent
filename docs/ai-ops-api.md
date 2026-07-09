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
    "max_tool_rounds": 4
  }'
```

Available internal tools:

- `server.list`
- `server.get`
- `server.exec`

`server.exec` is non-interactive, has the same timeout and output guardrails as the MCP tool, and still enforces the current user's server permissions. The optional `server_ids` field narrows which servers the model may touch for that request.
