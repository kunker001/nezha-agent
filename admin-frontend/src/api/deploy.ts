import {
    DeployRelease,
    DeployReleaseMetadata,
    DeployScript,
    DeployTargetScriptInput,
    DeployTemplate,
} from "@/types/deploy"

import { FetcherMethod, fetcher, formDataFetcher } from "./api"

export const createDeployScript = (
    data: Pick<DeployScript, "name" | "content" | "description" | "server_id">,
) => fetcher<number>(FetcherMethod.POST, "/api/v1/deploy/scripts", data)

export const updateDeployScript = (
    id: number,
    data: Pick<DeployScript, "name" | "content" | "description" | "server_id">,
) => fetcher<void>(FetcherMethod.PATCH, `/api/v1/deploy/scripts/${id}`, data)

export const deleteDeployScripts = (ids: number[]) =>
    fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/deploy/scripts", ids)

export interface DeployTemplatePayload {
    name: string
    description?: string
    target_path: string
    common_script_source?: DeployTemplate["common_script_source"]
    common_script_id?: number
    common_script_name?: string
    common_script_content?: string
    targets: DeployTargetScriptInput[]
}

export const createDeployTemplate = (data: DeployTemplatePayload) =>
    fetcher<number>(FetcherMethod.POST, "/api/v1/deploy/templates", data)

export const updateDeployTemplate = (id: number, data: DeployTemplatePayload) =>
    fetcher<void>(FetcherMethod.PATCH, `/api/v1/deploy/templates/${id}`, data)

export const copyDeployTemplate = (id: number) =>
    fetcher<number>(FetcherMethod.POST, `/api/v1/deploy/templates/${id}/copy`)

export const deleteDeployTemplates = (ids: number[]) =>
    fetcher<void>(FetcherMethod.POST, "/api/v1/batch-delete/deploy/templates", ids)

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

export type { DeployRelease, DeployTemplate }
