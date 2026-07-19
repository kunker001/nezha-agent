export type DeploySourceType = "local_path" | "upload"
export type DeployScriptSource = "library" | "inline"
export type DeployScriptMode = "common" | "prepend" | "append" | "replace"
export type DeployReleaseStatus =
    | "pending"
    | "running"
    | "succeeded"
    | "partially_failed"
    | "failed"

export interface DeployScript {
    id: number
    user_id: number
    name: string
    content: string
    description?: string
    server_id?: number
    server_name?: string
    created_at: string
    updated_at: string
}

export interface DeployTargetScriptInput {
    server_id: number
    script_source: DeployScriptSource
    script_id?: number
    script_name?: string
    script_content?: string
    script_mode?: DeployScriptMode
}

export interface DeployTemplateTarget extends DeployTargetScriptInput {
    id: number
    template_id: number
    server_name: string
}

export interface DeployTemplate {
    id: number
    user_id: number
    name: string
    description?: string
    target_path: string
    common_script_source?: DeployScriptSource
    common_script_id?: number
    common_script_name?: string
    common_script_content?: string
    targets: DeployTemplateTarget[]
    created_at: string
    updated_at: string
}

export interface DeployReleaseTarget {
    id: number
    release_id: number
    server_id: number
    server_name: string
    status: "pending" | "running" | "succeeded" | "failed"
    phase: string
    bytes_transferred: number
    artifact_sha256?: string
    duration_ms?: number
    exit_code?: number
    stdout?: string
    stderr?: string
    stdout_truncated?: boolean
    stderr_truncated?: boolean
    started_at?: string
    finished_at?: string
    error?: string
    template_target_id?: number
    script_source?: DeployScriptSource
    script_id?: number
    script_name?: string
    script_content?: string
    change_kind?: "unchanged" | "script_replaced" | "server_added"
    script_mode?: DeployScriptMode
}

export interface DeployRelease {
    id: number
    user_id: number
    name: string
    source_type: DeploySourceType
    source_name: string
    source_is_dir: boolean
    target_path: string
    script_source: DeployScriptSource
    script_id?: number
    script_name: string
    script_content: string
    timeout_seconds: number
    status: DeployReleaseStatus
    server_ids: number[]
    started_at?: string
    finished_at?: string
    error?: string
    template_id?: number
    template_name?: string
    removed_server_ids?: number[]
    targets?: DeployReleaseTarget[]
    created_at: string
}

export interface DeployReleaseMetadata {
    name: string
    source_type: DeploySourceType
    local_path?: string
    target_path: string
    server_ids: number[]
    script_source: DeployScriptSource
    script_id?: number
    script_name?: string
    script_content?: string
    timeout_seconds: number
    template_id?: number
    targets?: DeployTargetScriptInput[]
}
