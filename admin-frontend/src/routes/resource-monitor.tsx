import { Card } from "@astryxdesign/core/Card"
import { Heading } from "@astryxdesign/core/Heading"
import { swrFetcher } from "@/api/api"
import { getResourceSnapshot } from "@/api/inspect"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isServerOnline, sortServersOnlineFirst } from "@/lib/server-status"
import { ModelServer } from "@/types"
import { ProcessUsage, ResourceSnapshot } from "@/types/inspect"
import copy from "copy-to-clipboard"
import {
    Activity,
    Copy,
    Cpu,
    HardDrive,
    Loader2,
    MemoryStick,
    Radar,
    RefreshCw,
    Search,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

interface HistoryPoint {
    ts: number
    cpu: number
    mem: number
}

const MAX_HISTORY_POINTS = 60

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function formatUptime(sec: number): string {
    if (!sec || sec <= 0) return "-"
    const d = Math.floor(sec / 86400)
    const h = Math.floor((sec % 86400) / 3600)
    const m = Math.floor((sec % 3600) / 60)
    if (d > 0) return `${d}天 ${h}小时 ${m}分`
    if (h > 0) return `${h}小时 ${m}分`
    return `${m}分钟`
}

function usageColorClass(pct: number): string {
    if (pct >= 85) return "bg-red-500"
    if (pct >= 65) return "bg-amber-500"
    return "bg-emerald-500"
}

function usageTextColor(pct: number): string {
    if (pct >= 85) return "text-red-600 dark:text-red-400"
    if (pct >= 65) return "text-amber-600 dark:text-amber-400"
    return "text-emerald-600 dark:text-emerald-400"
}

interface TrendChartProps {
    title: string
    points: number[]
    strokeClass: string
    fillClass: string
    latestValue: number
}

function TrendChart({ title, points, strokeClass, fillClass, latestValue }: TrendChartProps) {
    const w = 420
    const h = 110
    const padX = 4
    const padY = 8

    const { linePath, areaPath } = useMemo(() => {
        if (points.length === 0) return { linePath: "", areaPath: "" }
        const step = points.length > 1 ? (w - padX * 2) / (points.length - 1) : 0
        const coords = points.map((v, idx) => {
            const x = points.length === 1 ? w - padX : padX + idx * step
            const clamped = Math.max(0, Math.min(100, v))
            const y = h - padY - (clamped / 100) * (h - padY * 2)
            return { x, y }
        })
        if (coords.length === 1) {
            const c = coords[0]
            return {
                linePath: `M ${padX} ${c.y.toFixed(1)} L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`,
                areaPath: `M ${padX} ${h - padY} L ${padX} ${c.y.toFixed(1)} L ${c.x.toFixed(1)} ${c.y.toFixed(1)} L ${c.x.toFixed(1)} ${h - padY} Z`,
            }
        }
        const dLine = coords
            .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
            .join(" ")
        const first = coords[0]
        const last = coords[coords.length - 1]
        const dArea = `${dLine} L ${last.x.toFixed(1)} ${h - padY} L ${first.x.toFixed(1)} ${h - padY} Z`
        return { linePath: dLine, areaPath: dArea }
    }, [points])

    return (
        <Card padding={3}>
            <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-muted-foreground">{title}</span>
                <span className={`font-mono text-sm font-semibold tabular-nums ${usageTextColor(latestValue)}`}>
                    {latestValue.toFixed(1)}%
                </span>
            </div>
            <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28 overflow-visible">
                {[25, 50, 75].map((pct) => {
                    const y = h - padY - (pct / 100) * (h - padY * 2)
                    return (
                        <line
                            key={pct}
                            x1={padX}
                            y1={y}
                            x2={w - padX}
                            y2={y}
                            stroke="currentColor"
                            className="text-border"
                            strokeDasharray="3 3"
                            strokeWidth="1"
                        />
                    )
                })}
                {areaPath && <path d={areaPath} className={fillClass} />}
                {linePath && (
                    <path d={linePath} fill="none" className={strokeClass} strokeWidth="2" strokeLinejoin="round" />
                )}
            </svg>
            <div className="flex justify-between text-[10px] font-mono text-muted-foreground mt-1">
                <span>最近 {points.length} 次采样</span>
                <span>0% - 100%</span>
            </div>
        </Card>
    )
}

export default function ResourceMonitorPage() {
    const { t } = useTranslation()
    const { data: servers } = useSWR<ModelServer[]>("/api/v1/server", swrFetcher, {
        revalidateOnFocus: false,
    })
    const [searchParams, setSearchParams] = useSearchParams()
    const sortedServers = useMemo(() => sortServersOnlineFirst(servers ?? []), [servers])

    const initialServerId = Number(searchParams.get("serverId") || 0)
    const [selectedServerId, setSelectedServerId] = useState<number>(initialServerId)
    const [refreshSec, setRefreshSec] = useState<number>(5)
    const [topN, setTopN] = useState<number>(30)

    const [snapshot, setSnapshot] = useState<ResourceSnapshot | null>(null)
    const [loading, setLoading] = useState(false)
    const [history, setHistory] = useState<HistoryPoint[]>([])

    const [procTab, setProcTab] = useState<"cpu" | "mem">("cpu")
    const [procSearch, setProcSearch] = useState("")
    const inFlightRef = useRef(false)

    useEffect(() => {
        if (selectedServerId === 0 && sortedServers.length > 0) {
            const online = sortedServers.find((s) => isServerOnline(s)) ?? sortedServers[0]
            if (online) {
                setSelectedServerId(online.id)
            }
        }
    }, [selectedServerId, sortedServers])

    const fetchSnapshot = useCallback(
        async (sid: number, limitN: number, showErrors: boolean) => {
            if (!sid || inFlightRef.current) return
            inFlightRef.current = true
            setLoading(true)
            try {
                const res = await getResourceSnapshot(sid, limitN, 350)
                setSnapshot(res)
                setHistory((prev) => {
                    const next = prev.concat({
                        ts: res.timestamp || Date.now(),
                        cpu: res.cpu.usagePercent,
                        mem: res.memory.usedPercent,
                    })
                    if (next.length > MAX_HISTORY_POINTS) {
                        return next.slice(next.length - MAX_HISTORY_POINTS)
                    }
                    return next
                })
            } catch (err) {
                if (showErrors) {
                    toast.error("获取服务器性能指标失败", {
                        description: err instanceof Error ? err.message : String(err),
                    })
                }
            } finally {
                inFlightRef.current = false
                setLoading(false)
            }
        },
        [],
    )

    useEffect(() => {
        if (selectedServerId > 0) {
            const currentParam = Number(searchParams.get("serverId") || 0)
            if (currentParam !== selectedServerId) {
                setSearchParams({ serverId: String(selectedServerId) }, { replace: true })
            }
            setSnapshot(null)
            setHistory([])
            void fetchSnapshot(selectedServerId, topN, true)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedServerId])

    useEffect(() => {
        if (!selectedServerId || refreshSec <= 0) return
        const id = window.setInterval(() => {
            void fetchSnapshot(selectedServerId, topN, false)
        }, refreshSec * 1000)
        return () => window.clearInterval(id)
    }, [selectedServerId, refreshSec, topN, fetchSnapshot])

    const activeProcesses: ProcessUsage[] = useMemo(() => {
        if (!snapshot) return []
        const list =
            (procTab === "cpu" ? snapshot.topCpuProcesses : snapshot.topMemProcesses) ?? []
        const q = procSearch.trim().toLowerCase()
        if (!q) return list
        return list.filter((p) =>
            `${p.pid} ${p.user} ${p.name} ${p.command}`.toLowerCase().includes(q),
        )
    }, [snapshot, procTab, procSearch])

    const memSegments = useMemo(() => {
        if (!snapshot || snapshot.memory.totalBytes <= 0) {
            return { usedPct: 0, bufPct: 0, cachePct: 0 }
        }
        const tot = snapshot.memory.totalBytes
        const usedPct = (snapshot.memory.usedBytes * 100) / tot
        const bufPct = (snapshot.memory.buffersBytes * 100) / tot
        const cachePct = (snapshot.memory.cachedBytes * 100) / tot
        return { usedPct, bufPct, cachePct }
    }, [snapshot])

    return (
        <div className="flex flex-col gap-3 w-full">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <Cpu className="h-5 w-5 text-primary" />
                    <Heading level={1}>{t("ResourceMonitor")}</Heading>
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

                    <select
                        className="h-9 rounded-md border bg-background px-2.5 text-xs"
                        value={refreshSec}
                        onChange={(e) => setRefreshSec(Number(e.target.value))}
                    >
                        <option value={0}>自动刷新: 关闭</option>
                        <option value={3}>每 3s 刷新</option>
                        <option value={5}>每 5s 刷新</option>
                        <option value={10}>每 10s 刷新</option>
                    </select>

                    <Button
                        variant="outline"
                        size="sm"
                        disabled={!selectedServerId || loading}
                        onClick={() => void fetchSnapshot(selectedServerId, topN, true)}
                    >
                        <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
                        立即采样
                    </Button>

                    {selectedServerId > 0 && (
                        <>
                            <Button variant="outline" size="sm" asChild>
                                <Link to={`/dashboard/disk-analysis?serverId=${selectedServerId}`}>
                                    <HardDrive className="h-3.5 w-3.5 mr-1.5" />
                                    磁盘分析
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

            {!snapshot && loading ? (
                <Card padding={6}>
                    <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        正在采样远程服务器 CPU、内存与进程状态...
                    </div>
                </Card>
            ) : snapshot ? (
                <>
                    {/* Top 4 KPI Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <Card padding={3}>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                                <span>CPU 总使用率</span>
                                <Cpu className="h-4 w-4" />
                            </div>
                            <div className={`mt-1 text-2xl font-semibold tabular-nums ${usageTextColor(snapshot.cpu.usagePercent)}`}>
                                {snapshot.cpu.usagePercent.toFixed(1)}%
                            </div>
                            <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                <div
                                    className={`h-full ${usageColorClass(snapshot.cpu.usagePercent)}`}
                                    style={{ width: `${Math.min(100, snapshot.cpu.usagePercent)}%` }}
                                />
                            </div>
                            <div className="mt-1.5 text-[11px] text-muted-foreground truncate" title={snapshot.cpu.model}>
                                {snapshot.cpu.cores} 核{snapshot.cpu.mhz > 0 ? ` · ${snapshot.cpu.mhz.toFixed(0)} MHz` : ""}
                                {snapshot.cpu.model ? ` · ${snapshot.cpu.model}` : ""}
                            </div>
                        </Card>

                        <Card padding={3}>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                                <span>系统负载 (Load Avg)</span>
                                <Activity className="h-4 w-4" />
                            </div>
                            <div className="mt-1 text-xl font-semibold font-mono tabular-nums">
                                {snapshot.cpu.load1.toFixed(2)} / {snapshot.cpu.load5.toFixed(2)} /{" "}
                                {snapshot.cpu.load15.toFixed(2)}
                            </div>
                            <div className="mt-2 text-[11px] text-muted-foreground">
                                运行队列: <strong className="text-foreground">{snapshot.cpu.runningProcs}</strong> /{" "}
                                {snapshot.cpu.totalProcs} 进程
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                                运行时长: {formatUptime(snapshot.cpu.uptimeSec)}
                            </div>
                        </Card>

                        <Card padding={3}>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                                <span>物理内存占用</span>
                                <MemoryStick className="h-4 w-4" />
                            </div>
                            <div className={`mt-1 text-2xl font-semibold tabular-nums ${usageTextColor(snapshot.memory.usedPercent)}`}>
                                {snapshot.memory.usedPercent.toFixed(1)}%
                            </div>
                            <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                <div
                                    className={`h-full ${usageColorClass(snapshot.memory.usedPercent)}`}
                                    style={{ width: `${Math.min(100, snapshot.memory.usedPercent)}%` }}
                                />
                            </div>
                            <div className="mt-1.5 text-[11px] text-muted-foreground font-mono">
                                已用 {formatBytes(snapshot.memory.usedBytes)} / {formatBytes(snapshot.memory.totalBytes)} (可用{" "}
                                {formatBytes(snapshot.memory.availableBytes)})
                            </div>
                        </Card>

                        <Card padding={3}>
                            <div className="flex items-center justify-between text-xs text-muted-foreground">
                                <span>Swap 交换分区</span>
                                <HardDrive className="h-4 w-4" />
                            </div>
                            <div className="mt-1 text-2xl font-semibold tabular-nums">
                                {snapshot.memory.swapTotalBytes > 0
                                    ? `${snapshot.memory.swapUsedPercent.toFixed(1)}%`
                                    : "未启用"}
                            </div>
                            <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                <div
                                    className={`h-full ${usageColorClass(snapshot.memory.swapUsedPercent)}`}
                                    style={{ width: `${Math.min(100, snapshot.memory.swapUsedPercent)}%` }}
                                />
                            </div>
                            <div className="mt-1.5 text-[11px] text-muted-foreground font-mono">
                                {snapshot.memory.swapTotalBytes > 0
                                    ? `${formatBytes(snapshot.memory.swapUsedBytes)} / ${formatBytes(snapshot.memory.swapTotalBytes)}`
                                    : "SwapTotal = 0"}
                            </div>
                        </Card>
                    </div>

                    {/* Rolling Trend Charts */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <TrendChart
                            title="CPU 实时占用趋势"
                            points={history.map((h) => h.cpu)}
                            strokeClass="stroke-blue-500"
                            fillClass="fill-blue-500/15"
                            latestValue={snapshot.cpu.usagePercent}
                        />
                        <TrendChart
                            title="内存 实时占用趋势"
                            points={history.map((h) => h.mem)}
                            strokeClass="stroke-emerald-500"
                            fillClass="fill-emerald-500/15"
                            latestValue={snapshot.memory.usedPercent}
                        />
                    </div>

                    {/* CPU Breakdown + Per-Core Grid & Memory Details */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <Card padding={3}>
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-medium">CPU 时间片构成 & 单核负载</span>
                                <span className="text-[11px] font-mono text-muted-foreground">
                                    Idle {snapshot.cpu.idlePercent.toFixed(1)}%
                                </span>
                            </div>

                            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center rounded-md border bg-muted/20 p-2 text-xs mb-3">
                                <div>
                                    <div className="text-[10px] text-muted-foreground">User</div>
                                    <div className="font-mono font-medium">{snapshot.cpu.userPercent.toFixed(1)}%</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-muted-foreground">Sys</div>
                                    <div className="font-mono font-medium">{snapshot.cpu.sysPercent.toFixed(1)}%</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-muted-foreground">IOWait</div>
                                    <div className="font-mono font-medium">{snapshot.cpu.iowaitPercent.toFixed(1)}%</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-muted-foreground">Nice</div>
                                    <div className="font-mono font-medium">{snapshot.cpu.nicePercent.toFixed(1)}%</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-muted-foreground">IRQ</div>
                                    <div className="font-mono font-medium">{snapshot.cpu.irqPercent.toFixed(1)}%</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-muted-foreground">Steal</div>
                                    <div className="font-mono font-medium">{snapshot.cpu.stealPercent.toFixed(1)}%</div>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-[180px] overflow-y-auto pr-1">
                                {(snapshot.cpu.perCore ?? []).map((core) => (
                                    <div key={core.core} className="rounded border px-2 py-1.5 text-xs">
                                        <div className="flex items-center justify-between font-mono mb-1">
                                            <span className="text-muted-foreground">{core.core}</span>
                                            <span className="font-semibold">{core.usage.toFixed(1)}%</span>
                                        </div>
                                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                            <div
                                                className={`h-full ${usageColorClass(core.usage)}`}
                                                style={{ width: `${Math.min(100, core.usage)}%` }}
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </Card>

                        <Card padding={3}>
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-medium">内存组成详情 (/proc/meminfo)</span>
                                <span className="text-[11px] font-mono text-muted-foreground">
                                    Total {formatBytes(snapshot.memory.totalBytes)}
                                </span>
                            </div>

                            {/* Segmented memory bar */}
                            <div className="h-3 w-full rounded-full bg-muted overflow-hidden flex mb-3">
                                <div
                                    className="bg-blue-500 h-full"
                                    style={{ width: `${Math.min(100, memSegments.usedPct)}%` }}
                                    title={`实际已用 ${formatBytes(snapshot.memory.usedBytes)}`}
                                />
                                <div
                                    className="bg-amber-500 h-full"
                                    style={{ width: `${Math.min(100 - memSegments.usedPct, memSegments.bufPct)}%` }}
                                    title={`Buffers ${formatBytes(snapshot.memory.buffersBytes)}`}
                                />
                                <div
                                    className="bg-emerald-500 h-full"
                                    style={{
                                        width: `${Math.min(
                                            100 - memSegments.usedPct - memSegments.bufPct,
                                            memSegments.cachePct,
                                        )}%`,
                                    }}
                                    title={`Page Cache ${formatBytes(snapshot.memory.cachedBytes)}`}
                                />
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                                        <span className="h-2 w-2 rounded-full bg-blue-500" />
                                        实际已用 (Used)
                                    </div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.usedBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground">可用 (Available)</div>
                                    <div className="mt-0.5 font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                        {formatBytes(snapshot.memory.availableBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground">完全空闲 (Free)</div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.freeBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                                        <span className="h-2 w-2 rounded-full bg-amber-500" />
                                        Buffers
                                    </div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.buffersBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                                        Page Cache
                                    </div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.cachedBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground">Slab (内核缓存)</div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.slabBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground">可回收 Slab</div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.sReclaimable)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground">共享内存 (Shmem)</div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.sharedBytes)}
                                    </div>
                                </div>
                                <div className="rounded border p-2">
                                    <div className="text-[11px] text-muted-foreground">Swap 已用</div>
                                    <div className="mt-0.5 font-mono font-semibold">
                                        {formatBytes(snapshot.memory.swapUsedBytes)}
                                    </div>
                                </div>
                            </div>
                        </Card>
                    </div>

                    {/* Top Processes Card */}
                    <Card padding={0}>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => setProcTab("cpu")}
                                    className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                                        procTab === "cpu"
                                            ? "bg-primary text-primary-foreground"
                                            : "bg-muted text-muted-foreground hover:text-foreground"
                                    }`}
                                >
                                    CPU 占用排行
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setProcTab("mem")}
                                    className={`rounded-md px-2.5 py-1 font-medium cursor-pointer ${
                                        procTab === "mem"
                                            ? "bg-primary text-primary-foreground"
                                            : "bg-muted text-muted-foreground hover:text-foreground"
                                    }`}
                                >
                                    内存占用排行
                                </button>
                            </div>

                            <div className="flex items-center gap-2">
                                <select
                                    className="h-7 rounded-md border bg-background px-2 text-xs"
                                    value={topN}
                                    onChange={(e) => {
                                        const nextN = Number(e.target.value)
                                        setTopN(nextN)
                                        if (selectedServerId) {
                                            void fetchSnapshot(selectedServerId, nextN, true)
                                        }
                                    }}
                                >
                                    <option value={15}>Top 15</option>
                                    <option value={30}>Top 30</option>
                                    <option value={50}>Top 50</option>
                                    <option value={100}>Top 100</option>
                                </select>

                                <div className="relative w-56">
                                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                                    <Input
                                        className="h-7 pl-7 text-xs"
                                        placeholder="筛选 PID / 用户 / 命令行..."
                                        value={procSearch}
                                        onChange={(e) => setProcSearch(e.target.value)}
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                            <table className="w-full text-xs border-collapse min-w-[840px]">
                                <thead className="sticky top-0 bg-muted/90 backdrop-blur border-b text-left text-muted-foreground">
                                    <tr>
                                        <th className="py-2 px-3 w-20">PID</th>
                                        <th className="py-2 px-3 w-28">用户</th>
                                        <th className="py-2 px-3 w-28 text-right">CPU %</th>
                                        <th className="py-2 px-3 w-28 text-right">内存 %</th>
                                        <th className="py-2 px-3 w-24 text-right">物理内存 RSS</th>
                                        <th className="py-2 px-3 w-24 text-right">虚拟内存 VSZ</th>
                                        <th className="py-2 px-3 w-16">状态</th>
                                        <th className="py-2 px-3 w-24">运行时长</th>
                                        <th className="py-2 px-3">完整命令</th>
                                        <th className="py-2 px-3 w-14 text-right">复制</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {activeProcesses.map((proc) => (
                                        <tr key={`${procTab}-${proc.pid}`} className="border-b border-border/50 hover:bg-muted/40">
                                            <td className="py-1.5 px-3 font-mono text-muted-foreground">{proc.pid}</td>
                                            <td className="py-1.5 px-3 font-mono truncate max-w-[110px]" title={proc.user}>
                                                {proc.user}
                                            </td>
                                            <td className="py-1.5 px-3 text-right font-mono font-semibold tabular-nums">
                                                {proc.cpuPercent.toFixed(1)}%
                                            </td>
                                            <td className="py-1.5 px-3 text-right font-mono font-semibold tabular-nums">
                                                {proc.memPercent.toFixed(1)}%
                                            </td>
                                            <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                                                {formatBytes(proc.rssBytes)}
                                            </td>
                                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-muted-foreground">
                                                {formatBytes(proc.vszBytes)}
                                            </td>
                                            <td className="py-1.5 px-3 font-mono text-muted-foreground">{proc.state || "-"}</td>
                                            <td className="py-1.5 px-3 font-mono text-muted-foreground">{proc.elapsed || "-"}</td>
                                            <td className="py-1.5 px-3 font-mono max-w-[340px] truncate" title={proc.command}>
                                                {proc.command}
                                            </td>
                                            <td className="py-1.5 px-3 text-right">
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 px-2 text-xs"
                                                    onClick={() => {
                                                        copy(proc.command)
                                                        toast.success("已复制命令行", { description: proc.command })
                                                    }}
                                                >
                                                    <Copy className="h-3 w-3" />
                                                </Button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                </>
            ) : (
                <Card padding={6}>
                    <div className="text-center text-sm text-muted-foreground">
                        请选择一台在线 Linux 服务器查看实时 CPU 与内存占用
                    </div>
                </Card>
            )}
        </div>
    )
}
