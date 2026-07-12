import { afterEach, expect, test, vi } from "vitest"

import {
    chatWithAIModel,
    createAIModel,
    decideAIToolApproval,
    deleteAIModel,
    executeAICommand,
    listAIConversationMessages,
    listAIConversations,
    listAIModels,
    parseAIServerIDsInput,
    updateAIModel,
} from "../api/ai"

const realFetch = globalThis.fetch

afterEach(() => {
    globalThis.fetch = realFetch
    vi.restoreAllMocks()
})

test("listAIModels GETs /api/v1/ai/models", async () => {
    const calls: Array<{ url: string; method: string }> = []
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        calls.push({ url: String(input), method: String(init?.method ?? "GET") })
        return new Response(
            JSON.stringify({
                success: true,
                data: [
                    {
                        id: 1,
                        user_id: 1,
                        name: "deepseek",
                        provider: "deepseek",
                        base_url: "https://api.deepseek.com",
                        model: "deepseek-chat",
                        api_key_hint: "sk-...abcd",
                        enabled: true,
                        created_at: "2026-01-01T00:00:00Z",
                        updated_at: "2026-01-01T00:00:00Z",
                    },
                ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    const got = await listAIModels()
    expect(calls).toHaveLength(1)
    expect(calls[0].method).toBe("GET")
    expect(calls[0].url).toContain("/api/v1/ai/models")
    expect(got[0].provider).toBe("deepseek")
})

test("createAIModel POSTs provider, model and api_key", async () => {
    let captured: { url: string; method: string; body: any } | null = null
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        captured = {
            url: String(input),
            method: String(init?.method ?? ""),
            body: init?.body ? JSON.parse(init.body as string) : null,
        }
        return new Response(
            JSON.stringify({
                success: true,
                data: {
                    id: 2,
                    user_id: 1,
                    name: "ops",
                    provider: "openai",
                    base_url: "https://api.openai.com/v1",
                    model: "gpt-4.1",
                    enabled: true,
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    await createAIModel({
        name: "ops",
        provider: "openai",
        model: "gpt-4.1",
        api_key: "sk-test",
        enabled: true,
    })

    expect(captured).not.toBeNull()
    expect(captured!.method).toBe("POST")
    expect(captured!.url).toContain("/api/v1/ai/models")
    expect(captured!.body.api_key).toBe("sk-test")
})

test("updateAIModel PATCHes /api/v1/ai/models/:id", async () => {
    const calls: Array<{ url: string; method: string; body: any }> = []
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        calls.push({
            url: String(input),
            method: String(init?.method ?? ""),
            body: init?.body ? JSON.parse(init.body as string) : null,
        })
        return new Response(JSON.stringify({ success: true, data: {} }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        })
    }) as unknown as typeof fetch

    await updateAIModel(7, { enabled: false })
    expect(calls[0].method).toBe("PATCH")
    expect(calls[0].url).toContain("/api/v1/ai/models/7")
    expect(calls[0].body.enabled).toBe(false)
})

test("deleteAIModel DELETEs /api/v1/ai/models/:id", async () => {
    const calls: Array<{ url: string; method: string }> = []
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        calls.push({ url: String(input), method: String(init?.method ?? "GET") })
        return new Response(JSON.stringify({ success: true, data: null }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        })
    }) as unknown as typeof fetch

    await deleteAIModel(9)
    expect(calls[0].method).toBe("DELETE")
    expect(calls[0].url).toContain("/api/v1/ai/models/9")
})

test("chatWithAIModel POSTs chat payload", async () => {
    let captured: any
    globalThis.fetch = vi.fn(async (_input: any, init?: any) => {
        captured = init?.body ? JSON.parse(init.body as string) : null
        return new Response(
            JSON.stringify({
                success: true,
                data: {
                    conversation_id: 5,
                    answer: "done",
                    tool_calls: [{ name: "server.list", arguments: {}, result: [] }],
                },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    const got = await chatWithAIModel({
        model_id: 1,
        message: "check",
        server_ids: [1, 2],
        max_tool_rounds: 2,
        permission_mode: "confirm",
    })
    expect(captured.server_ids).toEqual([1, 2])
    expect(captured.permission_mode).toBe("confirm")
    expect(got.answer).toBe("done")
})

test("decideAIToolApproval POSTs approval decision", async () => {
    let captured: any
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        captured = {
            url: String(input),
            method: String(init?.method ?? ""),
            body: init?.body ? JSON.parse(init.body as string) : null,
        }
        return new Response(
            JSON.stringify({
                success: true,
                data: {
                    approval: {
                        id: 17,
                        conversation_id: 8,
                        batch_id: "batch",
                        tool_call_id: "call",
                        tool_name: "server.exec",
                        arguments: { server_id: 7, cmd: "uptime" },
                        status: "succeeded",
                        expires_at: "2026-01-01T00:00:00Z",
                        created_at: "2026-01-01T00:00:00Z",
                        updated_at: "2026-01-01T00:00:00Z",
                    },
                },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    const got = await decideAIToolApproval(17, {
        approved: true,
        reason: "looks safe",
    })

    expect(captured.method).toBe("POST")
    expect(captured.url).toContain("/api/v1/ai/approvals/17")
    expect(captured.body).toEqual({ approved: true, reason: "looks safe" })
    expect(got.approval.status).toBe("succeeded")
})

test("listAIConversations filters by model_id", async () => {
    const calls: Array<{ url: string; method: string }> = []
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        calls.push({ url: String(input), method: String(init?.method ?? "GET") })
        return new Response(
            JSON.stringify({
                success: true,
                data: [{ id: 8, model_id: 2, title: "check disk", created_at: "", updated_at: "" }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    const got = await listAIConversations(2)
    expect(calls[0].method).toBe("GET")
    expect(calls[0].url).toContain("/api/v1/ai/conversations")
    expect(calls[0].url).toContain("model_id=2")
    expect(got[0].title).toBe("check disk")
})

test("listAIConversationMessages GETs history messages", async () => {
    const calls: Array<{ url: string; method: string }> = []
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
        calls.push({ url: String(input), method: String(init?.method ?? "GET") })
        return new Response(
            JSON.stringify({
                success: true,
                data: [
                    {
                        id: 1,
                        conversation_id: 8,
                        role: "assistant",
                        content: "done",
                        created_at: "",
                    },
                ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    const got = await listAIConversationMessages(8)
    expect(calls[0].url).toContain("/api/v1/ai/conversations/8/messages")
    expect(got[0].content).toBe("done")
})

test("executeAICommand POSTs ai exec payload", async () => {
    let captured: any
    globalThis.fetch = vi.fn(async (_input: any, init?: any) => {
        captured = init?.body ? JSON.parse(init.body as string) : null
        return new Response(
            JSON.stringify({
                success: true,
                data: { exit_code: 0, stdout: "ok", stderr: "", duration_ms: 12 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }) as unknown as typeof fetch

    const got = await executeAICommand({
        server_id: 7,
        cmd: "sh",
        args: ["-c", "uptime"],
        timeout_seconds: 30,
    })
    expect(captured.server_id).toBe(7)
    expect(captured.args).toEqual(["-c", "uptime"])
    expect(got.stdout).toBe("ok")
})

test("parseAIServerIDsInput accepts unique positive IDs", () => {
    expect(parseAIServerIDsInput("1, 2, 2,3")).toEqual({ ok: true, value: [1, 2, 3] })
    expect(parseAIServerIDsInput("")).toEqual({ ok: true, value: undefined })
    expect(parseAIServerIDsInput("1,,2").ok).toBe(false)
    expect(parseAIServerIDsInput("0").ok).toBe(false)
})
