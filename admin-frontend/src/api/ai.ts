import { FetcherMethod, csrfHeaders, fetcher } from "./api"

export type AIProvider = "openai" | "deepseek" | "custom"
export type AIPermissionMode = "auto" | "confirm" | "observer"

export interface AIModelView {
    id: number
    user_id: number
    name: string
    provider: AIProvider
    base_url: string
    model: string
    api_key_hint?: string
    enabled: boolean
    created_at: string
    updated_at: string
}

export interface AIModelCreateRequest {
    name: string
    provider: AIProvider
    base_url?: string
    model: string
    api_key: string
    enabled?: boolean
}

export interface AIModelUpdateRequest {
    name?: string
    provider?: AIProvider
    base_url?: string
    model?: string
    api_key?: string
    enabled?: boolean
}

export interface AIChatToolCall {
    id?: string
    approval_id?: number
    name: string
    arguments: unknown
    result?: unknown
    error?: string
    status?: string
    requires_approval?: boolean
}

export interface AIChatRequest {
    model_id: number
    conversation_id?: number
    message: string
    server_ids?: number[]
    max_tool_rounds?: number
    permission_mode?: AIPermissionMode
}

export interface AIChatResponse {
    conversation_id: number
    answer: string
    reasoning_content?: string
    tool_calls?: AIChatToolCall[]
    status?: string
    permission_mode?: AIPermissionMode
}

export interface AIConversation {
    id: number
    model_id: number
    title?: string
    created_at: string
    updated_at: string
}

export interface AIMessage {
    id: number
    conversation_id: number
    role: "user" | "assistant" | "tool"
    content?: string
    reasoning_content?: string
    tool_name?: string
    tool_call_id?: string
    tool_args_json?: string
    tool_result_json?: string
    created_at: string
}

export interface AIExecRequest {
    server_id: number
    cmd: string
    args?: string[]
    cwd?: string
    timeout_seconds?: number
    stdin?: string
    max_output_bytes?: number
}

export interface AIExecResult {
    exit_code: number
    stdout: string
    stderr: string
    duration_ms: number
    stdout_truncated?: boolean
    stderr_truncated?: boolean
    timed_out?: boolean
    error?: string
}

export interface AIToolApprovalView {
    id: number
    conversation_id: number
    batch_id: string
    tool_call_id: string
    tool_name: string
    arguments: unknown
    status: string
    decision_reason?: string
    result?: unknown
    error?: string
    expires_at: string
    created_at: string
    updated_at: string
}

export interface AIToolApprovalDecisionRequest {
    approved: boolean
    reason?: string
}

export interface AIToolApprovalDecisionResponse {
    approval: AIToolApprovalView
    continuation?: AIChatResponse
    continuation_error?: string
}

export const AI_PROVIDER_OPTIONS: Array<{ value: AIProvider; label: string }> = [
    { value: "deepseek", label: "DeepSeek" },
    { value: "openai", label: "OpenAI" },
    { value: "custom", label: "Custom" },
]

export const listAIModels = async (): Promise<AIModelView[]> => {
    return fetcher<AIModelView[]>(FetcherMethod.GET, "/api/v1/ai/models", null)
}

export const createAIModel = async (data: AIModelCreateRequest): Promise<AIModelView> => {
    return fetcher<AIModelView>(FetcherMethod.POST, "/api/v1/ai/models", data)
}

export const updateAIModel = async (
    id: number,
    data: AIModelUpdateRequest,
): Promise<AIModelView> => {
    return fetcher<AIModelView>(FetcherMethod.PATCH, `/api/v1/ai/models/${id}`, data)
}

export const deleteAIModel = async (id: number): Promise<void> => {
    return fetcher<void>(FetcherMethod.DELETE, `/api/v1/ai/models/${id}`, null)
}

export interface AIModelTestResult {
    ok: boolean
    model: string
    latency_ms: number
}

export interface AIConversationCancelResponse {
    conversation_id: number
    cancelled: boolean
    active: boolean
}

export interface AIChatStreamCallbacks {
    onConversationStarted?: (payload: {
        conversation_id: number
        permission_mode: AIPermissionMode
    }) => void
    onProviderStarted?: (payload: { round: number }) => void
    onReasoningDelta?: (delta: string) => void
    onAssistantDelta?: (delta: string) => void
    onToolStarted?: (call: { id?: string; name: string; arguments: unknown }) => void
    onToolCompleted?: (call: AIChatToolCall) => void
    onApprovalRequired?: (res: AIChatResponse) => void
}

export const testAIModel = async (id: number): Promise<AIModelTestResult> => {
    return fetcher<AIModelTestResult>(FetcherMethod.POST, `/api/v1/ai/models/${id}/test`, null)
}

export const chatWithAIModel = async (data: AIChatRequest): Promise<AIChatResponse> => {
    return fetcher<AIChatResponse>(FetcherMethod.POST, "/api/v1/ai/chat", data)
}

export const streamChatWithAIModel = async (
    data: AIChatRequest,
    callbacks: AIChatStreamCallbacks = {},
    signal?: AbortSignal,
): Promise<AIChatResponse> => {
    const path = "/api/v1/ai/chat/stream"
    const response = await fetch(path, {
        method: FetcherMethod.POST,
        headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            ...csrfHeaders(FetcherMethod.POST, path),
        },
        body: JSON.stringify(data),
        signal,
    })
    if (!response.ok) {
        let message = response.statusText || `HTTP ${response.status}`
        try {
            const errJson = await response.json()
            if (typeof errJson?.error === "string" && errJson.error) {
                message = errJson.error
            }
        } catch {
            // ignore non-JSON error body
        }
        throw new Error(message)
    }
    if (!response.body) {
        throw new Error("streaming response body is unavailable")
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder("utf-8")
    let buffer = ""
    let finalResponse: AIChatResponse | null = null
    let streamError: string | null = null

    const dispatchBlock = (block: string) => {
        const lines = block.split(/\r?\n/)
        let eventName = "message"
        const dataLines: string[] = []
        for (const line of lines) {
            if (!line || line.startsWith(":")) continue
            if (line.startsWith("event:")) {
                eventName = line.slice(6).trim()
            } else if (line.startsWith("data:")) {
                dataLines.push(line.slice(5).trimStart())
            }
        }
        if (dataLines.length === 0) return
        let payload: any
        try {
            payload = JSON.parse(dataLines.join("\n"))
        } catch {
            return
        }
        switch (eventName) {
            case "conversation.started":
                callbacks.onConversationStarted?.(payload)
                break
            case "provider.started":
                callbacks.onProviderStarted?.(payload)
                break
            case "reasoning.delta":
                if (typeof payload?.delta === "string" && payload.delta) {
                    callbacks.onReasoningDelta?.(payload.delta)
                }
                break
            case "assistant.delta":
                if (typeof payload?.delta === "string" && payload.delta) {
                    callbacks.onAssistantDelta?.(payload.delta)
                }
                break
            case "tool.started":
                callbacks.onToolStarted?.(payload)
                break
            case "tool.completed":
                callbacks.onToolCompleted?.(payload)
                break
            case "approval.required":
                callbacks.onApprovalRequired?.(payload)
                break
            case "done":
                finalResponse = payload as AIChatResponse
                break
            case "error":
                streamError =
                    typeof payload?.message === "string" && payload.message
                        ? payload.message
                        : "stream failed"
                break
        }
    }

    while (true) {
        const { done, value } = await reader.read()
        if (value) {
            buffer += decoder.decode(value, { stream: !done })
            let sepIdx = buffer.search(/\r?\n\r?\n/)
            while (sepIdx !== -1) {
                const block = buffer.slice(0, sepIdx)
                const match = buffer.slice(sepIdx).match(/^\r?\n\r?\n/)
                buffer = buffer.slice(sepIdx + (match ? match[0].length : 2))
                if (block.trim()) dispatchBlock(block)
                sepIdx = buffer.search(/\r?\n\r?\n/)
            }
        }
        if (done) {
            if (buffer.trim()) dispatchBlock(buffer)
            break
        }
    }

    if (streamError) {
        throw new Error(streamError)
    }
    if (!finalResponse) {
        throw new Error("stream ended before completion")
    }
    return finalResponse
}

export const listAIConversations = async (modelID?: number): Promise<AIConversation[]> => {
    return fetcher<AIConversation[]>(
        FetcherMethod.GET,
        "/api/v1/ai/conversations",
        modelID ? { model_id: modelID } : null,
    )
}

export const updateAIConversation = async (id: number, title: string): Promise<AIConversation> => {
    return fetcher<AIConversation>(FetcherMethod.PATCH, `/api/v1/ai/conversations/${id}`, { title })
}

export const deleteAIConversation = async (id: number): Promise<void> => {
    return fetcher<void>(FetcherMethod.DELETE, `/api/v1/ai/conversations/${id}`, null)
}

export const listAIConversationMessages = async (id: number): Promise<AIMessage[]> => {
    return fetcher<AIMessage[]>(FetcherMethod.GET, `/api/v1/ai/conversations/${id}/messages`, null)
}

export const listAIToolApprovals = async (
    conversationID: number,
    status?: string,
): Promise<AIToolApprovalView[]> => {
    return fetcher<AIToolApprovalView[]>(
        FetcherMethod.GET,
        `/api/v1/ai/conversations/${conversationID}/approvals`,
        status ? { status } : null,
    )
}

export const cancelAIConversationOperation = async (
    conversationID: number,
): Promise<AIConversationCancelResponse> => {
    return fetcher<AIConversationCancelResponse>(
        FetcherMethod.POST,
        `/api/v1/ai/conversations/${conversationID}/cancel`,
        null,
    )
}

export const executeAICommand = async (data: AIExecRequest): Promise<AIExecResult> => {
    return fetcher<AIExecResult>(FetcherMethod.POST, "/api/v1/ai/exec", data)
}

export const decideAIToolApproval = async (
    id: number,
    data: AIToolApprovalDecisionRequest,
): Promise<AIToolApprovalDecisionResponse> => {
    return fetcher<AIToolApprovalDecisionResponse>(
        FetcherMethod.POST,
        `/api/v1/ai/approvals/${id}`,
        data,
    )
}

export type ParseAIServerIDsResult =
    | { ok: true; value: number[] | undefined }
    | { ok: false; error: string }

export function parseAIServerIDsInput(raw: string): ParseAIServerIDsResult {
    const trimmed = raw.trim()
    if (trimmed === "") return { ok: true, value: undefined }
    const parts = trimmed.split(",").map((s) => s.trim())
    const out: number[] = []
    const seen = new Set<number>()
    for (const p of parts) {
        if (p === "") return { ok: false, error: "empty server id" }
        if (!/^\d+$/.test(p)) return { ok: false, error: `invalid server id: ${p}` }
        const n = Number(p)
        if (!Number.isSafeInteger(n) || n <= 0)
            return { ok: false, error: `invalid server id: ${p}` }
        if (seen.has(n)) continue
        seen.add(n)
        out.push(n)
    }
    return { ok: true, value: out }
}
