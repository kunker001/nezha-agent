import { ModelPortForwardForm } from "@/types"

import { FetcherMethod, fetcher } from "./api"

export const createPortForward = async (data: ModelPortForwardForm): Promise<number> => {
    return fetcher<number>(FetcherMethod.POST, "/api/v1/port-forward", data)
}

export const updatePortForward = async (id: number, data: ModelPortForwardForm): Promise<void> => {
    return fetcher<void>(FetcherMethod.PATCH, `/api/v1/port-forward/${id}`, data)
}

export const deletePortForward = async (id: number[]): Promise<void> => {
    return fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/port-forward", id)
}
