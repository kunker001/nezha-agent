import {
    CaptureConfig,
    CaptureOfflinePackage,
    CaptureServerEnvInfo,
    CaptureStats,
    MultiCaptureConfig,
    MultiCaptureStatus,
    PacketDetail,
    StartCaptureResponse,
    TCPClientListResponse,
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

export const listCaptureTCPClients = (serverId: number, port?: number) => {
    const q = port && port > 0 ? `?port=${port}` : ""
    return fetcher<TCPClientListResponse>(
        FetcherMethod.GET,
        `/api/v1/capture/tcp-clients/${serverId}${q}`,
    )
}

export const startMultiCapture = (cfg: MultiCaptureConfig) =>
    fetcher<MultiCaptureStatus>(FetcherMethod.POST, "/api/v1/capture/multi/start", cfg)

export const stopMultiCapture = (sessionId: string) =>
    fetcher<MultiCaptureStatus>(FetcherMethod.POST, `/api/v1/capture/multi/${sessionId}/stop`)

export const getMultiCaptureStatus = (sessionId: string) =>
    fetcher<MultiCaptureStatus>(FetcherMethod.GET, `/api/v1/capture/multi/${sessionId}/status`)

export const getMultiClientExportUrl = (sessionId: string, clientKey: string) =>
    `/api/v1/capture/multi/${sessionId}/client/${encodeURIComponent(clientKey)}/export`

export const getMultiExportAllUrl = (sessionId: string) =>
    `/api/v1/capture/multi/${sessionId}/export-all`
