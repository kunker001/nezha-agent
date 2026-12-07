import {
    DiskDirAnalysis,
    DiskOverview,
    DiskScanCacheResponse,
    LargeFilesResult,
    ResourceSnapshot,
} from "@/types/inspect"

import { FetcherMethod, fetcher } from "./api"

export const getDiskOverview = (serverId: number) =>
    fetcher<DiskOverview>(FetcherMethod.GET, `/api/v1/inspect/disk/${serverId}/overview`)

export const analyzeDiskDir = (serverId: number, path: string, oneFileSystem = true) => {
    const params = new URLSearchParams({
        path,
        oneFileSystem: String(oneFileSystem),
    })
    return fetcher<DiskDirAnalysis>(
        FetcherMethod.GET,
        `/api/v1/inspect/disk/${serverId}/dir?${params.toString()}`,
    )
}

export const scanDiskLargeFiles = (
    serverId: number,
    path: string,
    minSizeMB = 50,
    limit = 50,
    oneFileSystem = true,
) => {
    const params = new URLSearchParams({
        path,
        minSizeMB: String(minSizeMB),
        limit: String(limit),
        oneFileSystem: String(oneFileSystem),
    })
    return fetcher<LargeFilesResult>(
        FetcherMethod.GET,
        `/api/v1/inspect/disk/${serverId}/large-files?${params.toString()}`,
    )
}

export const getDiskScanCache = (serverId: number, path?: string) => {
    const q = path ? `?${new URLSearchParams({ path }).toString()}` : ""
    return fetcher<DiskScanCacheResponse>(
        FetcherMethod.GET,
        `/api/v1/inspect/disk/${serverId}/cache${q}`,
    )
}

export const getResourceSnapshot = (serverId: number, topN = 30, sampleMs = 350) => {
    const params = new URLSearchParams({
        topN: String(topN),
        sampleMs: String(sampleMs),
    })
    return fetcher<ResourceSnapshot>(
        FetcherMethod.GET,
        `/api/v1/inspect/resource/${serverId}?${params.toString()}`,
    )
}
