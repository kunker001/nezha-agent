import {
    CaptureConfig,
    CaptureOfflinePackage,
    CaptureServerEnvInfo,
    CaptureStats,
    PacketDetail,
    StartCaptureResponse,
} from "@/types/capture"

import { FetcherMethod, fetcher } from "./api"

export const listCapturePackages = () =>
    fetcher<CaptureOfflinePackage[]>(FetcherMethod.GET, "/api/v1/capture/packages")

export const detectCaptureEnv = (serverId: number) =>
    fetcher<CaptureServerEnvInfo>(FetcherMethod.GET, `/api/v1/capture/env/${serverId}`)

export const installCaptureTcpdump = (serverId: number, packageId?: string) =>
    fetcher<CaptureServerEnvInfo>(
        FetcherMethod.POST,
        `/api/v1/capture/install/${serverId}`,
        packageId ? { packageId } : {},
    )

export const startCapture = (cfg: CaptureConfig) =>
    fetcher<StartCaptureResponse>(FetcherMethod.POST, "/api/v1/capture/start", cfg)

export const stopCaptureSession = (sessionId: string) =>
    fetcher<CaptureStats>(FetcherMethod.POST, `/api/v1/capture/session/${sessionId}/stop`)

export const clearCaptureSession = (sessionId: string) =>
    fetcher<void>(FetcherMethod.POST, `/api/v1/capture/session/${sessionId}/clear`)

export const getCapturePacketDetail = (sessionId: string, no: number) =>
    fetcher<PacketDetail>(FetcherMethod.GET, `/api/v1/capture/session/${sessionId}/packet/${no}`)

export const getCaptureExportUrl = (sessionId: string) =>
    `/api/v1/capture/session/${sessionId}/export`
