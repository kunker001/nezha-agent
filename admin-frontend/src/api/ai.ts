import { FetcherMethod, fetcher } from "./api"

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

export const chatWithAIModel = async (data: AIChatRequest): Promise<AIChatResponse> => {
    return fetcher<AIChatResponse>(FetcherMethod.POST, "/api/v1/ai/chat", data)
}

export const listAIConversations = async (modelID?: number): Promise<AIConversation[]> => {
    return fetcher<AIConversation[]>(
        FetcherMethod.GET,
        "/api/v1/ai/conversations",
        modelID ? { model_id: modelID } : null,
    )
}

export const listAIConversationMessages = async (id: number): Promise<AIMessage[]> => {
    return fetcher<AIMessage[]>(FetcherMethod.GET, `/api/v1/ai/conversations/${id}/messages`, null)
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
