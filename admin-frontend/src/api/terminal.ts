import { ModelCreateTerminalResponse, ModelTerminalSession } from "@/types"

import { FetcherMethod, fetcher } from "./api"

export const createTerminal = async (
    serverId: number,
    forceNew = false,
    sessionId?: string,
): Promise<ModelCreateTerminalResponse> => {
    return fetcher<ModelCreateTerminalResponse>(FetcherMethod.POST, "/api/v1/terminal", {
        server_id: serverId,
        force_new: forceNew,
        session_id: sessionId,
    })
}

export const listTerminalSessions = async (): Promise<ModelTerminalSession[]> => {
    return fetcher<ModelTerminalSession[]>(FetcherMethod.GET, "/api/v1/terminal/sessions")
}

export const closeTerminalSession = async (sessionId: string): Promise<void> => {
    return fetcher<void>(FetcherMethod.DELETE, `/api/v1/terminal/session/${sessionId}`)
}
