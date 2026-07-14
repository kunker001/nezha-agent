import { DeployRelease, DeployReleaseMetadata, DeployScript } from "@/types/deploy"

import { FetcherMethod, fetcher, formDataFetcher } from "./api"

export const createDeployScript = (data: Pick<DeployScript, "name" | "content" | "description">) =>
    fetcher<number>(FetcherMethod.POST, "/api/v1/deploy/scripts", data)

export const updateDeployScript = (
    id: number,
    data: Pick<DeployScript, "name" | "content" | "description">,
) => fetcher<void>(FetcherMethod.PATCH, `/api/v1/deploy/scripts/${id}`, data)

export const deleteDeployScripts = (ids: number[]) =>
    fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/deploy/scripts", ids)

export const createDeployRelease = (
    metadata: DeployReleaseMetadata,
    file?: File,
    onProgress?: (percent: number) => void,
) => {
    const data = new FormData()
    data.append("metadata", JSON.stringify(metadata))
    if (file) data.append("file", file)
    return formDataFetcher<number>("/api/v1/deploy/releases", data, onProgress)
}

export const runDeployRelease = (id: number) =>
    fetcher<void>(FetcherMethod.POST, `/api/v1/deploy/releases/${id}/run`)

export const copyDeployRelease = (id: number) =>
    fetcher<number>(FetcherMethod.POST, `/api/v1/deploy/releases/${id}/copy`)

export const deleteDeployReleases = (ids: number[]) =>
    fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/deploy/releases", ids)

export type { DeployRelease }
