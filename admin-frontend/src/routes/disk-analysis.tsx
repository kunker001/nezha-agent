import { Card } from "@astryxdesign/core/Card"
import { Heading } from "@astryxdesign/core/Heading"
import { swrFetcher } from "@/api/api"
import {
    analyzeDiskDir,
    getDiskOverview,
    getDiskScanCache,
    scanDiskLargeFiles,
} from "@/api/inspect"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isServerOnline, sortServersOnlineFirst } from "@/lib/server-status"
import { ModelServer } from "@/types"
import {
    DiskDirAnalysis,
    DiskOverview,
    DiskScanCacheSummary,
    LargeFilesResult,
} from "@/types/inspect"
import copy from "copy-to-clipboard"
import {
    ArrowUp,
    ChevronRight,
    Clock,
    Copy,
    Cpu,
    Database,
    File as FileIcon,
    Folder,
    HardDrive,
    Link2,
    Loader2,
    Play,
    Radar,
    RefreshCw,
    RotateCw,
    Search,
} from "lucide-react"
import { DateTime } from "luxon"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`
    if (bytes < 1024 * 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
    return `${(bytes / 1024 / 1024 / 1024 / 1024).toFixed(2)} TB`
}

function formatModTime(epochSec: number): string {
    if (!epochSec || epochSec <= 0) return "-"
    return DateTime.fromSeconds(epochSec).toFormat("yyyy-MM-dd HH:mm")
}

function formatScannedAt(epochMs?: number): string {
    if (!epochMs || epochMs <= 0) return "-"
    return DateTime.fromMillis(epochMs).toFormat("yyyy-MM-dd HH:mm:ss")
}

function barColorClass(pct: number): string {
    if (pct >= 90) return "bg-red-500"
    if (pct >= 75) return "bg-amber-500"
    return "bg-emerald-500"
}

const QUICK_PATHS = ["/", "/var", "/var/log", "/home", "/opt", "/tmp"]

export default function DiskAnalysisPage() {
    const { t } = useTranslation()
    const { data: servers } = useSWR<ModelServer[]>("/api/v1/server", swrFetcher, {
        revalidateOnFocus: false,
    })
    const [searchParams, setSearchParams] = useSearchParams()
    const sortedServers = useMemo(() => sortServersOnlineFirst(servers ?? []), [servers])

    const initialServerId = Number(searchParams.get("serverId") || 0)
    const [selectedServerId, setSelectedServerId] = useState<number>(initialServerId)

    const [overview, setOverview] = useState<DiskOverview | null>(null)
    const [loadingOverview, setLoadingOverview] = useState(false)
    const [showVirtualFS, setShowVirtualFS] = useState(false)

    const [currentPath, setCurrentPath] = useState("/")
    const [pathInput, setPathInput] = useState("/")
    const [oneFileSystem, setOneFileSystem] = useState(true)
    const [analysisTab, setAnalysisTab] = useState<"dir" | "large">("dir")

    const [dirData, setDirData] = useState<DiskDirAnalysis | null>(null)
    const [loadingDir, setLoadingDir] = useState(false)
    const [dirSearch, setDirSearch] = useState("")

    const [minSizeMB, setMinSizeMB] = useState(50)
    const [limit, setLimit] = useState(50)
    const [largeData, setLargeData] = useState<LargeFilesResult | null>(null)
    const [loadingLarge, setLoadingLarge] = useState(false)
    const [largeSearch, setLargeSearch] = useState("")

    const [scanHistory, setScanHistory] = useState<DiskScanCacheSummary[]>([])
    const [totalCacheBytes, setTotalCacheBytes] = useState(0)
    const [loadingCache, setLoadingCache] = useState(false)

    useEffect(() => {
        if (selectedServerId === 0 && sortedServers.length > 0) {
            const online = sortedServers.find((s) => isServerOnline(s)) ?? sortedServers[0]
            if (online) {
                setSelectedServerId(online.id)
            }
        }
    }, [selectedServerId, sortedServers])

    const loadOverview = useCallback(async (sid: number) => {
        if (!sid) return
        setLoadingOverview(true)
        try {
            const res = await getDiskOverview(sid)
            setOverview(res)
        } catch (err) {
            toast.error("获取磁盘分区概览失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setLoadingOverview(false)
        }
    }, [])

    const loadCachedScans = useCallback(async (sid: number, targetPath?: string) => {
        if (!sid) return null
        setLoadingCache(true)
        try {
            const res = await getDiskScanCache(sid, targetPath)
            setScanHistory(res.history ?? [])
            setTotalCacheBytes(res.totalCacheBytes ?? 0)
            if (targetPath) {
                setDirData(res.dirResult ?? null)
                setLargeData(res.largeResult ?? null)
            } else {
                setDirData(res.dirResult ?? null)
                setLargeData(res.largeResult ?? null)
                if (res.dirResult?.path) {
                    setCurrentPath(res.dirResult.path)
                    setPathInput(res.dirResult.path)
                } else if (res.largeResult?.path) {
                    setCurrentPath(res.largeResult.path)
                    setPathInput(res.largeResult.path)
                }
            }
            return res
        } catch {
            // ignore missing cache errors silently
            return null
        } finally {
            setLoadingCache(false)
        }
    }, [])

    const runDirScan = useCallback(
        async (sid: number, targetPath: string, oneFS: boolean) => {
            if (!sid) return
            setLoadingDir(true)
            try {
                const res = await analyzeDiskDir(sid, targetPath, oneFS)
                setDirData(res)
                setCurrentPath(res.path)
                setPathInput(res.path)
                toast.success("目录空间扫描完成", {
                    description: `${res.path} (${formatBytes(res.totalBytes)})`,
                })
                // Refresh stored scan history metadata from DB
                try {
                    const cacheMeta = await getDiskScanCache(sid, res.path)
                    setScanHistory(cacheMeta.history ?? [])
                    setTotalCacheBytes(cacheMeta.totalCacheBytes ?? 0)
                } catch {
                    // ignore
                }
            } catch (err) {
                toast.error("目录空间分析失败", {
                    description: err instanceof Error ? err.message : String(err),
                })
            } finally {
                setLoadingDir(false)
            }
        },
        [],
    )

    const runLargeFilesScan = useCallback(
        async (sid: number, targetPath: string, minMB: number, lim: number, oneFS: boolean) => {
            if (!sid) return
            setLoadingLarge(true)
            try {
                const res = await scanDiskLargeFiles(sid, targetPath, minMB, lim, oneFS)
                setLargeData(res)
                toast.success("大文件扫描完成", {
                    description: `${res.path} · 命中 ${res.totalFound} 个文件`,
                })
                try {
                    const cacheMeta = await getDiskScanCache(sid, res.path)
                    setScanHistory(cacheMeta.history ?? [])
                    setTotalCacheBytes(cacheMeta.totalCacheBytes ?? 0)
                } catch {
                    // ignore
                }
            } catch (err) {
                toast.error("大文件扫描失败", {
                    description: err instanceof Error ? err.message : String(err),
                })
            } finally {
                setLoadingLarge(false)
            }
        },
        [],
    )

    // On server change: only run lightweight df overview + load cached scan results from DB.
    // Never automatically trigger du/find!
    useEffect(() => {
        if (selectedServerId > 0) {
            const currentParam = Number(searchParams.get("serverId") || 0)
            if (currentParam !== selectedServerId) {
                setSearchParams({ serverId: String(selectedServerId) }, { replace: true })
            }
            setOverview(null)
            setDirData(null)
            setLargeData(null)
            setScanHistory([])
            setTotalCacheBytes(0)
            setCurrentPath("/")
            setPathInput("/")
            void loadOverview(selectedServerId)
            void loadCachedScans(selectedServerId)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedServerId])

    // Navigating to a path updates path state and loads any stored cache for that path (no auto-scan).
    const selectPathFromCache = useCallback(
        (nextPath: string, switchTab?: "dir" | "large") => {
            const normalized = nextPath.trim() || "/"
            setCurrentPath(normalized)
            setPathInput(normalized)
            if (switchTab) {
                setAnalysisTab(switchTab)
            }
            if (selectedServerId > 0) {
                void loadCachedScans(selectedServerId, normalized)
            }
        },
        [selectedServerId, loadCachedScans],
    )

    const handleManualScanCurrent = () => {
        if (!selectedServerId) return
        const target = pathInput.trim() || currentPath || "/"
        setCurrentPath(target)
        setPathInput(target)
        if (analysisTab === "dir") {
            void runDirScan(selectedServerId, target, oneFileSystem)
        } else {
            void runLargeFilesScan(selectedServerId, target, minSizeMB, limit, oneFileSystem)
        }
    }

    const visiblePartitions = useMemo(() => {
        const list = overview?.partitions ?? []
        return showVirtualFS ? list : list.filter((p) => !p.isVirtual)
    }, [overview, showVirtualFS])

    const breadcrumbs = useMemo(() => {
        if (currentPath === "/") return [{ label: "/", path: "/" }]
        const segs = currentPath.split("/").filter(Boolean)
        const out = [{ label: "/", path: "/" }]
        let acc = ""
        for (const s of segs) {
            acc += "/" + s
            out.push({ label: s, path: acc })
        }
        return out
    }, [currentPath])

    const filteredDirEntries = useMemo(() => {
        const list = dirData?.entries ?? []
        const q = dirSearch.trim().toLowerCase()
        if (!q) return list
        return list.filter((e) => e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q))
    }, [dirData, dirSearch])

    const filteredLargeFiles = useMemo(() => {
        const list = largeData?.files ?? []
        const q = largeSearch.trim().toLowerCase()
        if (!q) return list
        return list.filter(
            (f) => f.path.toLowerCase().includes(q) || f.extension.toLowerCase().includes(q),
        )
    }, [largeData, largeSearch])

    const hasDirForCurrentPath = Boolean(dirData && dirData.path === currentPath)
    const hasLargeForCurrentPath = Boolean(largeData && largeData.path === currentPath)
    const activeHasCache = analysisTab === "dir" ? hasDirForCurrentPath : hasLargeForCurrentPath
    const isScanningActive = analysisTab === "dir" ? loadingDir : loadingLarge

    return (
        <div className="flex flex-col gap-3 w-full">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <HardDrive className="h-5 w-5 text-primary" />
                    <Heading level={1}>{t("DiskAnalysis")}</Heading>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">目标服务器</span>
                    <select
                        className="h-9 rounded-md border bg-background px-3 text-sm min-w-[220px]"
                        value={selectedServerId}
                        onChange={(e) => setSelectedServerId(Number(e.target.value))}
                    >
                        <option value={0}>请选择 Linux 服务器...</option>
                        {sortedServers.map((s) => (
                            <option key={s.id} value={s.id}>
                                {isServerOnline(s) ? "● " : "○ "}
                                {s.name} (#{s.id})
                            </option>
                        ))}
                    </select>

                    <Button
                        variant="outline"
                        size="sm"
                        disabled={!selectedServerId || loadingOverview}
                        onClick={() => void loadOverview(selectedServerId)}
                    >
                        <RefreshCw
                            className={`h-3.5 w-3.5 mr-1.5 ${loadingOverview ? "animate-spin" : ""}`}
                        />
                        刷新分区
                    </Button>

                    {selectedServerId > 0 && (
                        <>
                            <Button variant="outline" size="sm" asChild>
                                <Link to={`/dashboard/resource-monitor?serverId=${selectedServerId}`}>
                                    <Cpu className="h-3.5 w-3.5 mr-1.5" />
                                    CPU / 内存
                                </Link>
                            </Button>
                            <Button variant="outline" size="sm" asChild>
                                <Link to={`/dashboard/capture?serverId=${selectedServerId}`}>
                                    <Radar className="h-3.5 w-3.5 mr-1.5" />
                                    网络抓包
                                </Link>
                            </Button>
                        </>
                    )}
                </div>
            </div>

            {/* Disk KPI Summary Cards */}
            {overview && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <Card padding={3}>
                        <div className="text-xs text-muted-foreground">物理磁盘总容量</div>
                        <div className="mt-1 text-xl font-semibold tabular-nums">
                            {formatBytes(overview.totalBytes)}
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                            {overview.physicalCount} 个物理挂载 / {overview.virtualCount} 个虚拟文件系统
                        </div>
                    </Card>
                    <Card padding={3}>
                        <div className="text-xs text-muted-foreground">已用空间</div>
                        <div className="mt-1 text-xl font-semibold tabular-nums">
                            {formatBytes(overview.usedBytes)}
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                            <div
                                className={`h-full ${barColorClass(overview.usedPercent)}`}
                                style={{ width: `${Math.min(100, overview.usedPercent)}%` }}
                            />
                        </div>
                    </Card>
                    <Card padding={3}>
                        <div className="text-xs text-muted-foreground">可用空间</div>
                        <div className="mt-1 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {formatBytes(overview.availBytes)}
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                            整体利用率 {overview.usedPercent.toFixed(1)}%
                        </div>
                    </Card>
                    <Card padding={3}>
                        <div className="text-xs text-muted-foreground">当前待分析目录</div>
                        <div
                            className="mt-1 text-base font-mono font-semibold truncate"
                            title={currentPath}
                        >
                            {currentPath}
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                            {dirData
                                ? `已存记录 ${formatBytes(dirData.totalBytes)} · 扫描于 ${formatScannedAt(dirData.scannedAt)}`
                                : "不会自动扫描，点击「开始扫描」触发"}
                        </div>
                    </Card>
                </div>
            )}

            {/* Partitions Table */}
            <Card padding={0}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 font-medium">
                        <span>磁盘分区与 Inode 使用情况</span>
                        {loadingOverview && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                        )}
                    </div>
                    <label className="flex items-center gap-1.5 text-muted-foreground cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={showVirtualFS}
                            onChange={(e) => setShowVirtualFS(e.target.checked)}
                        />
                        显示虚拟文件系统 (tmpfs / overlay 等)
                    </label>
                </div>
                <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
                    <table className="w-full text-xs border-collapse min-w-[780px]">
                        <thead className="sticky top-0 bg-muted/90 backdrop-blur border-b text-left text-muted-foreground">
                            <tr>
                                <th className="py-2 px-3">设备</th>
                                <th className="py-2 px-3">类型</th>
                                <th className="py-2 px-3">挂载点 (点击切换路径)</th>
                                <th className="py-2 px-3 text-right">总容量</th>
                                <th className="py-2 px-3 text-right">已用</th>
                                <th className="py-2 px-3 text-right">可用</th>
                                <th className="py-2 px-3 w-40">空间占比</th>
                                <th className="py-2 px-3 w-36">Inode 占用</th>
                            </tr>
                        </thead>
                        <tbody>
                            {visiblePartitions.map((p) => (
                                <tr
                                    key={`${p.device}-${p.mountPoint}`}
                                    onClick={() => selectPathFromCache(p.mountPoint)}
                                    className="border-b border-border/50 cursor-pointer hover:bg-muted/50"
                                >
                                    <td
                                        className="py-1.5 px-3 font-mono text-muted-foreground max-w-[160px] truncate"
                                        title={p.device}
                                    >
                                        {p.device}
                                    </td>
                                    <td className="py-1.5 px-3 font-mono">{p.fsType || "-"}</td>
                                    <td className="py-1.5 px-3 font-mono font-medium text-primary">
                                        {p.mountPoint}
                                    </td>
                                    <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                                        {formatBytes(p.totalBytes)}
                                    </td>
                                    <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                                        {formatBytes(p.usedBytes)}
                                    </td>
                                    <td className="py-1.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                        {formatBytes(p.availBytes)}
                                    </td>
                                    <td className="py-1.5 px-3">
                                        <div className="flex items-center gap-2">
                                            <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                                <div
                                                    className={`h-full ${barColorClass(p.usedPercent)}`}
                                                    style={{ width: `${Math.min(100, p.usedPercent)}%` }}
                                                />
                                            </div>
                                            <span className="font-mono w-11 text-right tabular-nums">
                                                {p.usedPercent.toFixed(1)}%
                                            </span>
                                        </div>
                                    </td>
                                    <td className="py-1.5 px-3">
                                        {p.inodesTotal > 0 ? (
                                            <div className="flex items-center gap-2">
                                                <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                                    <div
                                                        className={`h-full ${barColorClass(p.inodePercent)}`}
                                                        style={{ width: `${Math.min(100, p.inodePercent)}%` }}
                                                    />
                                                </div>
                                                <span className="font-mono w-11 text-right tabular-nums">
                                                    {p.inodePercent.toFixed(1)}%
                                                </span>
                                            </div>
                                        ) : (
                                            <span className="text-muted-foreground">-</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Card>

            {/* Directory Path & Manual Scan Toolbar */}
            <Card padding={3}>
                <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            size="sm"
                            variant="outline"
                            disabled={!selectedServerId || currentPath === "/" || isScanningActive}
                            onClick={() => {
                                const parent =
                                    currentPath === "/"
                                        ? "/"
                                        : currentPath.split("/").slice(0, -1).join("/") || "/"
                                selectPathFromCache(parent)
                            }}
                        >
                            <ArrowUp className="h-3.5 w-3.5 mr-1" />
                            上级目录
                        </Button>

                        <div className="flex items-center gap-1.5 flex-1 min-w-[240px]">
                            <Input
                                className="h-8 font-mono text-xs"
                                placeholder="输入绝对路径，如 /var/log"
                                value={pathInput}
                                onChange={(e) => setPathInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault()
                                        handleManualScanCurrent()
                                    }
                                }}
                            />
                            <Button
                                size="sm"
                                disabled={!selectedServerId || isScanningActive}
                                onClick={handleManualScanCurrent}
                            >
                                {isScanningActive ? (
                                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                ) : activeHasCache ? (
                                    <RotateCw className="h-3.5 w-3.5 mr-1.5" />
                                ) : (
                                    <Play className="h-3.5 w-3.5 mr-1.5" />
                                )}
                                {isScanningActive
                                    ? "正在扫描..."
                                    : activeHasCache
                                      ? "重新扫描"
                                      : "开始扫描"}
                            </Button>
                        </div>

                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={oneFileSystem}
                                onChange={(e) => setOneFileSystem(e.target.checked)}
                            />
                            仅限当前文件系统 (-x)
                        </label>
                    </div>

                    {/* Breadcrumb + Quick Paths */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1">
                            <span className="text-muted-foreground mr-1">当前位置:</span>
                            {breadcrumbs.map((b, idx) => (
                                <span key={b.path} className="inline-flex items-center">
                                    {idx > 0 && (
                                        <ChevronRight className="h-3 w-3 text-muted-foreground mx-0.5" />
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => selectPathFromCache(b.path)}
                                        className="rounded px-1.5 py-0.5 font-mono hover:bg-muted text-foreground cursor-pointer"
                                    >
                                        {b.label}
                                    </button>
                                </span>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                            <span className="text-muted-foreground mr-1">快捷目录:</span>
                            {QUICK_PATHS.map((qp) => (
                                <button
                                    key={qp}
                                    type="button"
                                    onClick={() => selectPathFromCache(qp)}
                                    className={`rounded-full border px-2 py-0.5 font-mono text-[11px] cursor-pointer ${
                                        currentPath === qp
                                            ? "border-primary bg-primary text-primary-foreground"
                                            : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
                                    }`}
                                >
                                    {qp}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Persisted Scan History Bar */}
                    {scanHistory.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t pt-2 text-xs">
                            <span className="inline-flex items-center gap-1 text-muted-foreground mr-1">
                                <Database className="h-3.5 w-3.5" />
                                已保存扫描记录 ({scanHistory.length} 条 · 占库 {formatBytes(totalCacheBytes)}):
                            </span>
                            {scanHistory.slice(0, 12).map((item) => {
                                const tabForItem =
                                    item.scanType === "large_files" ? "large" : "dir"
                                const isActive =
                                    currentPath === item.targetPath && analysisTab === tabForItem
                                return (
                                    <button
                                        key={`${item.scanType}-${item.id}`}
                                        type="button"
                                        onClick={() => selectPathFromCache(item.targetPath, tabForItem)}
                                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] cursor-pointer ${
                                            isActive
                                                ? "border-primary bg-primary/10 text-primary font-medium"
                                                : "border-border bg-muted/30 text-muted-foreground hover:bg-muted hover:text-foreground"
                                        }`}
                                        title={`扫描于 ${formatScannedAt(item.scannedAt)} · 耗时 ${item.durationMs}ms · 缓存 ${formatBytes(item.payloadSize)}`}
                                    >
                                        <span>
                                            [{item.scanType === "large_files" ? "大文件" : "目录"}]
                                        </span>
                                        <span>{item.targetPath}</span>
                                        <span className="opacity-75">
                                            ({formatBytes(item.totalBytes)})
                                        </span>
                                    </button>
                                )
                            })}
                        </div>
                    )}
                </div>
            </Card>

            {/* Sub-tabs: Directory Space Breakdown vs Large Files Scanner */}
            <div className="flex items-center justify-between gap-2 border-b pb-2">
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => setAnalysisTab("dir")}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                            analysisTab === "dir"
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted/50 text-muted-foreground hover:bg-muted"
                        }`}
                    >
                        目录空间占用
                    </button>
                    <button
                        type="button"
                        onClick={() => setAnalysisTab("large")}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                            analysisTab === "large"
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted/50 text-muted-foreground hover:bg-muted"
                        }`}
                    >
                        大文件扫描
                    </button>
                </div>

                {loadingCache && (
                    <span className="inline-flex items-center text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                        正在加载历史扫描记录...
                    </span>
                )}
            </div>

            {analysisTab === "dir" ? (
                <Card padding={0}>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-3">
                            <span>
                                目录总大小:{" "}
                                <strong className="font-mono text-foreground">
                                    {dirData ? formatBytes(dirData.totalBytes) : "-"}
                                </strong>
                            </span>
                            <span>
                                子项数:{" "}
                                <strong className="font-mono text-foreground">
                                    {dirData?.entries?.length ?? 0}
                                </strong>
                                {dirData?.truncated && " (显示前 200 项)"}
                            </span>
                            {dirData?.scannedAt && (
                                <span className="inline-flex items-center gap-1 text-muted-foreground">
                                    <Clock className="h-3 w-3" />
                                    扫描时间: {formatScannedAt(dirData.scannedAt)}
                                    {dirData.fromCache && (
                                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">
                                            已存记录
                                        </span>
                                    )}
                                </span>
                            )}
                            {loadingDir && (
                                <span className="inline-flex items-center text-muted-foreground">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                                    正在扫描目录空间...
                                </span>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                            <div className="relative w-52">
                                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <Input
                                    className="h-7 pl-7 text-xs"
                                    placeholder="筛选文件名..."
                                    value={dirSearch}
                                    onChange={(e) => setDirSearch(e.target.value)}
                                />
                            </div>
                            <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-xs"
                                disabled={!selectedServerId || loadingDir}
                                onClick={() =>
                                    void runDirScan(selectedServerId, currentPath, oneFileSystem)
                                }
                            >
                                {loadingDir ? (
                                    <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                                ) : (
                                    <RotateCw className="h-3 w-3 mr-1" />
                                )}
                                {dirData ? "重新扫描" : "开始扫描"}
                            </Button>
                        </div>
                    </div>

                    {!dirData ? (
                        <div className="flex flex-col items-center justify-center gap-2.5 py-12 px-6 text-center text-xs text-muted-foreground">
                            <Folder className="h-8 w-8 opacity-40" />
                            <p className="text-sm font-medium text-foreground">
                                {loadingDir
                                    ? `正在统计目录 ${currentPath} 空间占用...`
                                    : `目录 ${currentPath} 暂无已保存的扫描记录`}
                            </p>
                            <p className="max-w-md">
                                为避免进入页面时对服务器产生高磁盘 I/O，目录分析仅在手动点击后执行，扫描结果将自动保存供随时查看。
                            </p>
                            <Button
                                size="sm"
                                disabled={!selectedServerId || loadingDir}
                                onClick={() =>
                                    void runDirScan(selectedServerId, currentPath, oneFileSystem)
                                }
                            >
                                {loadingDir ? (
                                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                ) : (
                                    <Play className="h-3.5 w-3.5 mr-1.5" />
                                )}
                                开始扫描目录 ({currentPath})
                            </Button>
                        </div>
                    ) : (
                        <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
                            <table className="w-full text-xs border-collapse min-w-[720px]">
                                <thead className="sticky top-0 bg-muted/90 backdrop-blur border-b text-left text-muted-foreground">
                                    <tr>
                                        <th className="py-2 px-3">名称</th>
                                        <th className="py-2 px-3 w-20">类型</th>
                                        <th className="py-2 px-3 text-right w-28">占用大小</th>
                                        <th className="py-2 px-3 w-48">占当前目录比例</th>
                                        <th className="py-2 px-3 w-20">权限</th>
                                        <th className="py-2 px-3 w-36">修改时间</th>
                                        <th className="py-2 px-3 text-right w-20">操作</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredDirEntries.length === 0 ? (
                                        <tr>
                                            <td
                                                colSpan={7}
                                                className="py-10 text-center text-muted-foreground"
                                            >
                                                当前目录为空或无匹配项
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredDirEntries.map((entry) => {
                                            const isDir = entry.type === "dir"
                                            return (
                                                <tr
                                                    key={entry.path}
                                                    onClick={() => {
                                                        if (isDir) selectPathFromCache(entry.path)
                                                    }}
                                                    className={`border-b border-border/50 ${
                                                        isDir
                                                            ? "cursor-pointer hover:bg-muted/50"
                                                            : "hover:bg-muted/30"
                                                    }`}
                                                >
                                                    <td className="py-1.5 px-3">
                                                        <div className="flex items-center gap-2">
                                                            {isDir ? (
                                                                <Folder className="h-4 w-4 text-amber-500 shrink-0" />
                                                            ) : entry.type === "link" ? (
                                                                <Link2 className="h-4 w-4 text-blue-500 shrink-0" />
                                                            ) : (
                                                                <FileIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                                                            )}
                                                            <span
                                                                className={`font-mono truncate max-w-[280px] ${
                                                                    isDir
                                                                        ? "font-medium text-primary"
                                                                        : "text-foreground"
                                                                }`}
                                                                title={entry.path}
                                                            >
                                                                {entry.name}
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="py-1.5 px-3 text-muted-foreground">
                                                        {entry.type}
                                                    </td>
                                                    <td className="py-1.5 px-3 text-right font-mono font-medium tabular-nums">
                                                        {formatBytes(entry.sizeBytes)}
                                                    </td>
                                                    <td className="py-1.5 px-3">
                                                        <div className="flex items-center gap-2">
                                                            <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                                                <div
                                                                    className="h-full bg-primary"
                                                                    style={{
                                                                        width: `${Math.min(100, entry.percent)}%`,
                                                                    }}
                                                                />
                                                            </div>
                                                            <span className="font-mono w-12 text-right tabular-nums">
                                                                {entry.percent.toFixed(1)}%
                                                            </span>
                                                        </div>
                                                    </td>
                                                    <td className="py-1.5 px-3 font-mono text-muted-foreground">
                                                        {entry.mode || "-"}
                                                    </td>
                                                    <td className="py-1.5 px-3 font-mono text-muted-foreground">
                                                        {formatModTime(entry.modTime)}
                                                    </td>
                                                    <td
                                                        className="py-1.5 px-3 text-right"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            className="h-6 px-2 text-xs"
                                                            onClick={() => {
                                                                copy(entry.path)
                                                                toast.success("已复制路径", {
                                                                    description: entry.path,
                                                                })
                                                            }}
                                                        >
                                                            <Copy className="h-3 w-3" />
                                                        </Button>
                                                    </td>
                                                </tr>
                                            )
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Card>
            ) : (
                <div className="flex flex-col gap-3">
                    {/* Large file scan controls + extension breakdown */}
                    <Card padding={3}>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-muted-foreground">最小文件阈值:</span>
                                <select
                                    className="h-8 rounded-md border bg-background px-2 text-xs"
                                    value={minSizeMB}
                                    onChange={(e) => setMinSizeMB(Number(e.target.value))}
                                >
                                    <option value={1}>≥ 1 MB</option>
                                    <option value={10}>≥ 10 MB</option>
                                    <option value={50}>≥ 50 MB</option>
                                    <option value={100}>≥ 100 MB</option>
                                    <option value={500}>≥ 500 MB</option>
                                    <option value={1024}>≥ 1 GB</option>
                                </select>

                                <span className="text-muted-foreground ml-1">最多返回:</span>
                                <select
                                    className="h-8 rounded-md border bg-background px-2 text-xs"
                                    value={limit}
                                    onChange={(e) => setLimit(Number(e.target.value))}
                                >
                                    <option value={20}>Top 20</option>
                                    <option value={50}>Top 50</option>
                                    <option value={100}>Top 100</option>
                                    <option value={200}>Top 200</option>
                                </select>

                                <Button
                                    size="sm"
                                    disabled={!selectedServerId || loadingLarge}
                                    onClick={() =>
                                        void runLargeFilesScan(
                                            selectedServerId,
                                            currentPath,
                                            minSizeMB,
                                            limit,
                                            oneFileSystem,
                                        )
                                    }
                                >
                                    {loadingLarge ? (
                                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                    ) : largeData ? (
                                        <RotateCw className="h-3.5 w-3.5 mr-1.5" />
                                    ) : (
                                        <Play className="h-3.5 w-3.5 mr-1.5" />
                                    )}
                                    {loadingLarge
                                        ? "正在扫描..."
                                        : largeData
                                          ? "重新扫描"
                                          : "开始扫描大文件"}
                                </Button>
                            </div>

                            {largeData && (
                                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                                    <span>
                                        路径 <strong className="font-mono text-foreground">{largeData.path}</strong> · 命中{" "}
                                        <strong className="font-mono text-foreground">
                                            {largeData.totalFound}
                                        </strong>{" "}
                                        个文件 · 合计{" "}
                                        <strong className="font-mono text-foreground">
                                            {formatBytes(largeData.totalBytes)}
                                        </strong>{" "}
                                        · 耗时 {largeData.durationMs}ms
                                    </span>
                                    {largeData.scannedAt && (
                                        <span className="inline-flex items-center gap-1">
                                            <Clock className="h-3 w-3" />
                                            {formatScannedAt(largeData.scannedAt)}
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>

                        {largeData && (largeData.byExtension?.length ?? 0) > 0 && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="text-muted-foreground mr-1">按后缀分布:</span>
                                {(largeData.byExtension ?? []).slice(0, 10).map((ext) => (
                                    <button
                                        key={ext.extension}
                                        type="button"
                                        onClick={() =>
                                            setLargeSearch(
                                                ext.extension === "(无后缀)" ? "" : ext.extension,
                                            )
                                        }
                                        className="rounded-full border bg-muted/40 px-2.5 py-0.5 font-mono text-[11px] hover:bg-muted cursor-pointer"
                                    >
                                        {ext.extension} ({ext.count}) · {formatBytes(ext.totalBytes)}
                                    </button>
                                ))}
                            </div>
                        )}
                    </Card>

                    <Card padding={0}>
                        <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
                            <span className="font-medium">
                                大文件列表 ({filteredLargeFiles.length})
                            </span>
                            <div className="relative w-56">
                                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <Input
                                    className="h-7 pl-7 text-xs"
                                    placeholder="筛选文件路径或后缀..."
                                    value={largeSearch}
                                    onChange={(e) => setLargeSearch(e.target.value)}
                                />
                            </div>
                        </div>

                        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                            <table className="w-full text-xs border-collapse min-w-[740px]">
                                <thead className="sticky top-0 bg-muted/90 backdrop-blur border-b text-left text-muted-foreground">
                                    <tr>
                                        <th className="py-2 px-3 w-12">#</th>
                                        <th className="py-2 px-3">文件路径</th>
                                        <th className="py-2 px-3 w-24">后缀</th>
                                        <th className="py-2 px-3 text-right w-28">文件大小</th>
                                        <th className="py-2 px-3 w-36">修改时间</th>
                                        <th className="py-2 px-3 text-right w-20">复制</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredLargeFiles.length === 0 ? (
                                        <tr>
                                            <td
                                                colSpan={6}
                                                className="py-10 text-center text-muted-foreground"
                                            >
                                                {loadingLarge
                                                    ? "正在扫描大文件..."
                                                    : largeData
                                                      ? "未找到符合条件的大文件，可调低最小阈值后点击「重新扫描」"
                                                      : "暂无已保存的大文件扫描记录，请点击上方「开始扫描大文件」"}
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredLargeFiles.map((f, idx) => (
                                            <tr
                                                key={f.path}
                                                className="border-b border-border/50 hover:bg-muted/40"
                                            >
                                                <td className="py-1.5 px-3 font-mono text-muted-foreground">
                                                    {idx + 1}
                                                </td>
                                                <td
                                                    className="py-1.5 px-3 font-mono break-all"
                                                    title={f.path}
                                                >
                                                    {f.path}
                                                </td>
                                                <td className="py-1.5 px-3 font-mono text-muted-foreground">
                                                    {f.extension}
                                                </td>
                                                <td className="py-1.5 px-3 text-right font-mono font-semibold tabular-nums">
                                                    {formatBytes(f.sizeBytes)}
                                                </td>
                                                <td className="py-1.5 px-3 font-mono text-muted-foreground">
                                                    {formatModTime(f.modTime)}
                                                </td>
                                                <td className="py-1.5 px-3 text-right">
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        className="h-6 px-2 text-xs"
                                                        onClick={() => {
                                                            copy(f.path)
                                                            toast.success("已复制文件路径", {
                                                                description: f.path,
                                                            })
                                                        }}
                                                    >
                                                        <Copy className="h-3 w-3" />
                                                    </Button>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                </div>
            )}
        </div>
    )
}
