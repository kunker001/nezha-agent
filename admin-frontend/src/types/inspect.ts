export interface DiskPartition {
    device: string
    fsType: string
    mountPoint: string
    totalBytes: number
    usedBytes: number
    availBytes: number
    usedPercent: number
    inodesTotal: number
    inodesUsed: number
    inodesAvail: number
    inodePercent: number
    isVirtual: boolean
}

export interface DiskOverview {
    serverId: number
    serverName: string
    totalBytes: number
    usedBytes: number
    availBytes: number
    usedPercent: number
    partitions: DiskPartition[]
    virtualCount: number
    physicalCount: number
}

export interface DiskDirEntry {
    name: string
    path: string
    sizeBytes: number
    percent: number
    type: "dir" | "file" | "link" | "other"
    modTime: number
    mode: string
}

export interface DiskDirAnalysis {
    serverId: number
    path: string
    parentPath: string
    totalBytes: number
    entries: DiskDirEntry[]
    truncated: boolean
    durationMs: number
    scannedAt?: number
    fromCache?: boolean
}

export interface LargeFileEntry {
    path: string
    name: string
    dir: string
    extension: string
    sizeBytes: number
    modTime: number
}

export interface FileExtStat {
    extension: string
    count: number
    totalBytes: number
}

export interface LargeFilesResult {
    serverId: number
    path: string
    minSizeMB: number
    totalFound: number
    totalBytes: number
    files: LargeFileEntry[]
    byExtension: FileExtStat[]
    durationMs: number
    scannedAt?: number
    fromCache?: boolean
}

export interface DiskScanCacheSummary {
    id: number
    scanType: "dir" | "large_files"
    targetPath: string
    oneFileSystem: boolean
    minSizeMB?: number
    limitCount?: number
    totalBytes: number
    itemCount: number
    durationMs: number
    payloadSize: number
    scannedAt: number
}

export interface DiskScanCacheResponse {
    serverId: number
    dirResult?: DiskDirAnalysis | null
    largeResult?: LargeFilesResult | null
    history: DiskScanCacheSummary[]
    totalCacheBytes: number
}

export interface CPUCoreStat {
    core: string
    usage: number
    user: number
    system: number
    iowait: number
}

export interface CPUUsageInfo {
    model: string
    cores: number
    mhz: number
    usagePercent: number
    userPercent: number
    sysPercent: number
    nicePercent: number
    iowaitPercent: number
    irqPercent: number
    stealPercent: number
    idlePercent: number
    load1: number
    load5: number
    load15: number
    runningProcs: number
    totalProcs: number
    uptimeSec: number
    perCore: CPUCoreStat[]
}

export interface MemoryUsageInfo {
    totalBytes: number
    usedBytes: number
    availableBytes: number
    freeBytes: number
    buffersBytes: number
    cachedBytes: number
    slabBytes: number
    sReclaimable: number
    sUnreclaim: number
    sharedBytes: number
    usedPercent: number
    swapTotalBytes: number
    swapUsedBytes: number
    swapFreeBytes: number
    swapUsedPercent: number
}

export interface ProcessUsage {
    pid: number
    user: string
    name: string
    command: string
    state: string
    cpuPercent: number
    memPercent: number
    rssBytes: number
    vszBytes: number
    elapsed: string
}

export interface ResourceSnapshot {
    serverId: number
    serverName: string
    timestamp: number
    cpu: CPUUsageInfo
    memory: MemoryUsageInfo
    topCpuProcesses: ProcessUsage[]
    topMemProcesses: ProcessUsage[]
}
