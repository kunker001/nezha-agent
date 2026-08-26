import { FetcherMethod, fetcher } from "./api"

export interface RejectedAgentDevice {
    id: number
    client_uuid: string
    secret_hint: string
    last_ip: string
    attempts: number
    status: string
    created_at: string
    updated_at: string
}

export interface ApprovalUser {
    id: number
    username: string
    role: number
}

export const listRejectedAgentDevices = () =>
    fetcher<RejectedAgentDevice[]>(FetcherMethod.GET, "/api/v1/rejected-agent-devices", null)

export const listApprovalUsers = () =>
    fetcher<ApprovalUser[]>(FetcherMethod.GET, "/api/v1/user", null)

export const approveRejectedAgentDevice = (id: number, userId: number) =>
    fetcher<void>(FetcherMethod.POST, `/api/v1/rejected-agent-devices/${id}/approve`, {
        user_id: userId,
    })

export const denyRejectedAgentDevice = (id: number) =>
    fetcher<void>(FetcherMethod.POST, `/api/v1/rejected-agent-devices/${id}/deny`)
