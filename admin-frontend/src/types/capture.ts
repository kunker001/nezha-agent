export interface NetInterface {
    name: string
    ip: string
    state: string
    description?: string
}

export interface CaptureServerEnvInfo {
    serverId: number
    serverName: string
    osName: string
    osId: string
    osVersion: string
    kernel: string
    arch: string
    normalizedArch: string
    hasTcpdump: boolean
    tcpdumpPath: string
    tcpdumpVersion: string
    isRoot: boolean
    canSudo: boolean
    interfaces: NetInterface[]
    matchedPackageId: string
}

export interface CaptureOfflinePackage {
    id: string
    name: string
    version: string
    arch: string
    osTypes: string[]
    format: string
    size: number
    sha256: string
    builtin: boolean
    fileName: string
    description: string
}

export interface CaptureConfig {
    serverId: number
    interface: string
    srcIp: string
    dstIp: string
    filter: string
    gbChannelId: string
    sipMsgType: string
    maxPackets: number
    snaplen: number
    excludeSsh: boolean
    promiscuous: boolean
}

export interface PacketSummary {
    no: number
    timestamp: string
    srcAddr: string
    dstAddr: string
    protocol: string
    length: number
    info: string
    sipMsgType?: string
    gbCmdType?: string
    gbChannelIds?: string[]
}

export interface LayerField {
    key: string
    value: string
}

export interface ProtocolLayer {
    name: string
    summary: string
    fields: LayerField[]
}

export interface HexLine {
    offset: string
    hex: string
    ascii: string
}

export interface PacketDetail {
    summary: PacketSummary
    layers: ProtocolLayer[]
    hexDump: HexLine[]
    rawLen: number
}

export interface CaptureStats {
    sessionId?: string
    serverId?: number
    running: boolean
    totalPackets: number
    totalBytes: number
    elapsedSec: number
    packetsPerSec: number
    bytesPerSec: number
    protocols: Record<string, number>
    command: string
}

export interface StartCaptureResponse {
    sessionId: string
    serverId: number
    serverName: string
    command: string
}

export interface CaptureWSMessage {
    type: "packets" | "stats" | "stopped" | "log"
    data?: unknown
    stats?: CaptureStats
    error?: string
}
