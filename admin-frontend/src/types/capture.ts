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

export interface ListeningPort {
    port: number
    address: string
    process: string
}

export interface TCPClientInfo {
    key: string
    remoteIp: string
    remotePort: number
    localAddr: string
    localPort: number
    state: string
    recvQ: number
    sendQ: number
    process: string
}

export interface TCPClientListResponse {
    serverId: number
    serverName: string
    port: number
    clients: TCPClientInfo[]
    listeningPorts: ListeningPort[]
    source: string
}

export type MultiCaptureMatchMode = "endpoint" | "ip"

export interface MultiCaptureClientTarget {
    key: string
    remoteIp: string
    remotePort: number
    label?: string
}

export interface MultiCaptureConfig {
    serverId: number
    interface: string
    port: number
    matchMode: MultiCaptureMatchMode
    clients: MultiCaptureClientTarget[]
    snaplen: number
    promiscuous: boolean
}

export interface MultiClientCaptureStats {
    key: string
    remoteIp: string
    remotePort: number
    fileName: string
    packets: number
    bytes: number
    fileSize: number
    packetsPerSec: number
    lastPacketAt?: string
}

export interface MultiCaptureStatus {
    sessionId: string
    serverId: number
    serverName: string
    port: number
    matchMode: MultiCaptureMatchMode
    running: boolean
    totalPackets: number
    totalBytes: number
    elapsedSec: number
    command: string
    error?: string
    clients: MultiClientCaptureStats[]
}

export interface MultiCaptureWSMessage {
    type: "status" | "stopped"
    data?: MultiCaptureStatus
    error?: string
}
