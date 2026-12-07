import { Card } from "@astryxdesign/core/Card"
import {
    getMultiClientExportUrl,
    getMultiExportAllUrl,
    listCaptureTCPClients,
    startMultiCapture,
    stopMultiCapture,
} from "@/api/capture"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
    CaptureServerEnvInfo,
    ListeningPort,
    MultiCaptureMatchMode,
    MultiCaptureStatus,
    MultiCaptureWSMessage,
    MultiClientCaptureStats,
    TCPClientInfo,
} from "@/types/capture"
import {
    Archive,
    FileDown,
    Loader2,
    Network,
    Play,
    RefreshCw,
    Search,
    Square,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

interface TCPClientMultiCaptureProps {
    serverId: number
    env: CaptureServerEnvInfo | null
    disabled?: boolean
    onRunningChange?: (running: boolean) => void
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function stateBadgeClass(state: string): string {
    switch (state) {
        case "ESTABLISHED":
            return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
        case "TIME_WAIT":
        case "CLOSE_WAIT":
            return "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30"
        default:
            return "bg-muted text-muted-foreground border-border"
    }
}

function clientTargetKey(ip: string, port: number, mode: MultiCaptureMatchMode): string {
    const cleanIp = ip.trim().replace(/:/g, "-")
    return mode === "ip" ? cleanIp : `${cleanIp}_${port}`
}

export function TCPClientMultiCapture({
    serverId,
    env,
    disabled,
    onRunningChange,
}: TCPClientMultiCaptureProps) {
    const [portInput, setPortInput] = useState("")
    const [queriedPort, setQueriedPort] = useState<number>(0)
    const [listeningPorts, setListeningPorts] = useState<ListeningPort[]>([])
    const [clients, setClients] = useState<TCPClientInfo[]>([])
    const [sourceTool, setSourceTool] = useState("")
    const [loadingClients, setLoadingClients] = useState(false)

    const [iface, setIface] = useState("any")
    const [matchMode, setMatchMode] = useState<MultiCaptureMatchMode>("endpoint")
    const [searchQuery, setSearchQuery] = useState("")
    const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())

    const [sessionStatus, setSessionStatus] = useState<MultiCaptureStatus | null>(null)
    const [starting, setStarting] = useState(false)
    const [stopping, setStopping] = useState(false)

    const wsRef = useRef<WebSocket | null>(null)
    const stoppingRef = useRef(false)

    const isRunning = Boolean(sessionStatus?.running) || starting || stopping

    useEffect(() => {
        onRunningChange?.(isRunning)
    }, [isRunning, onRunningChange])

    const closeWS = useCallback(() => {
        if (wsRef.current) {
            const ws = wsRef.current
            wsRef.current = null
            ws.onmessage = null
            ws.onerror = null
            ws.onclose = null
            try {
                ws.close()
            } catch {
                // ignore
            }
        }
    }, [])

    useEffect(() => {
        return () => closeWS()
    }, [closeWS])

    const fetchClients = useCallback(
        async (targetServerId: number, targetPort?: number) => {
            if (!targetServerId) return
            setLoadingClients(true)
            try {
                const resp = await listCaptureTCPClients(targetServerId, targetPort)
                setListeningPorts(resp.listeningPorts ?? [])
                setClients(resp.clients ?? [])
                setSourceTool(resp.source || "")
                if (targetPort && targetPort > 0) {
                    setQueriedPort(targetPort)
                    // Default select all ESTABLISHED clients if none selected yet
                    const nextSelected = new Set<string>()
                    for (const c of resp.clients ?? []) {
                        if (c.state === "ESTABLISHED") {
                            nextSelected.add(c.key)
                        }
                    }
                    setSelectedKeys(nextSelected)
                }
            } catch (err) {
                toast.error("查询 TCP 客户端失败", {
                    description: err instanceof Error ? err.message : String(err),
                })
            } finally {
                setLoadingClients(false)
            }
        },
        [],
    )

    // Reset state & load listening TCP ports whenever server changes
    useEffect(() => {
        closeWS()
        stoppingRef.current = false
        setStopping(false)
        setStarting(false)
        setSessionStatus(null)
        setClients([])
        setListeningPorts([])
        setSelectedKeys(new Set())
        setQueriedPort(0)
        setIface("any")
        if (serverId > 0) {
            const p = parseInt(portInput.trim(), 10)
            void fetchClients(serverId, p >= 1 && p <= 65535 ? p : undefined)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serverId])

    const handleQueryPort = (overridePort?: number) => {
        if (!serverId || isRunning) return
        const p = overridePort ?? parseInt(portInput.trim(), 10)
        if (!Number.isFinite(p) || p < 1 || p > 65535) {
            toast.warning("请输入有效的 TCP 端口号 (1 - 65535)")
            return
        }
        if (overridePort !== undefined) {
            setPortInput(String(overridePort))
        }
        void fetchClients(serverId, p)
    }

    const connectMultiWS = useCallback(
        (sid: string) => {
            closeWS()
            const wsUrl = new URL(`/api/v1/ws/capture/multi/${sid}`, window.location.origin)
            wsUrl.protocol = wsUrl.protocol.replace("http", "ws")
            const ws = new WebSocket(wsUrl)
            wsRef.current = ws

            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(String(ev.data)) as MultiCaptureWSMessage
                    if (msg.type === "status" && msg.data) {
                        if (stoppingRef.current && msg.data.running) return
                        setSessionStatus(msg.data)
                    } else if (msg.type === "stopped") {
                        stoppingRef.current = false
                        setStopping(false)
                        if (msg.data) {
                            setSessionStatus({ ...msg.data, running: false })
                        } else {
                            setSessionStatus((prev) => (prev ? { ...prev, running: false } : prev))
                        }
                        if (msg.error) {
                            toast.error("多客户端抓包异常停止", { description: msg.error })
                        }
                    }
                } catch {
                    // ignore malformed frame
                }
            }

            ws.onerror = () => {
                if (!stoppingRef.current) {
                    toast.error("多客户端抓包 WebSocket 连接异常")
                }
            }
        },
        [closeWS],
    )

    const filteredClients = useMemo(() => {
        const q = searchQuery.trim().toLowerCase()
        if (!q) return clients
        return clients.filter((c) =>
            `${c.remoteIp}:${c.remotePort} ${c.localAddr}:${c.localPort} ${c.state} ${c.process}`
                .toLowerCase()
                .includes(q),
        )
    }, [clients, searchQuery])

    const selectedClients = useMemo(
        () => clients.filter((c) => selectedKeys.has(c.key)),
        [clients, selectedKeys],
    )

    const liveStatsByKey = useMemo(() => {
        const map = new Map<string, MultiClientCaptureStats>()
        for (const item of sessionStatus?.clients ?? []) {
            map.set(item.key, item)
        }
        return map
    }, [sessionStatus])

    const anyExportableFile = useMemo(
        () => (sessionStatus?.clients ?? []).some((c) => c.packets > 0),
        [sessionStatus],
    )

    const toggleClient = (key: string) => {
        if (isRunning) return
        setSelectedKeys((prev) => {
            const next = new Set(prev)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            return next
        })
    }

    const handleSelectAllFiltered = (checked: boolean) => {
        if (isRunning) return
        setSelectedKeys((prev) => {
            const next = new Set(prev)
            for (const c of filteredClients) {
                if (checked) next.add(c.key)
                else next.delete(c.key)
            }
            return next
        })
    }

    const handleSelectEstablished = () => {
        if (isRunning) return
        const next = new Set<string>()
        for (const c of filteredClients) {
            if (c.state === "ESTABLISHED") {
                next.add(c.key)
            }
        }
        setSelectedKeys(next)
    }

    const handleStartMultiCapture = async () => {
        if (!serverId || !env?.hasTcpdump || starting || stopping) return
        const port = queriedPort || parseInt(portInput.trim(), 10)
        if (!port || port < 1 || port > 65535) {
            toast.warning("请先输入并查询目标 TCP 端口")
            return
        }
        if (selectedClients.length === 0) {
            toast.warning("请至少勾选一个 TCP 客户端")
            return
        }

        const targetsMap = new Map<
            string,
            { key: string; remoteIp: string; remotePort: number; label: string }
        >()
        for (const c of selectedClients) {
            const targetKey = clientTargetKey(c.remoteIp, c.remotePort, matchMode)
            if (!targetsMap.has(targetKey)) {
                targetsMap.set(targetKey, {
                    key: targetKey,
                    remoteIp: c.remoteIp,
                    remotePort: matchMode === "ip" ? 0 : c.remotePort,
                    label: c.process || `${c.remoteIp}:${c.remotePort}`,
                })
            }
        }
        const targets = Array.from(targetsMap.values())
        if (targets.length > 100) {
            toast.warning("单次最多支持同时抓取 100 个客户端")
            return
        }

        setStarting(true)
        stoppingRef.current = false
        setStopping(false)
        try {
            const st = await startMultiCapture({
                serverId,
                interface: iface || "any",
                port,
                matchMode,
                clients: targets,
                snaplen: 0,
                promiscuous: true,
            })
            setSessionStatus(st)
            connectMultiWS(st.sessionId)
            toast.success(`已开始多客户端分流抓包 (${targets.length} 个文件)`, {
                description: st.command,
            })
        } catch (err) {
            toast.error("启动多客户端抓包失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setStarting(false)
        }
    }

    const handleStopMultiCapture = async () => {
        if (!sessionStatus?.sessionId || stoppingRef.current) return
        stoppingRef.current = true
        setStopping(true)
        try {
            const st = await stopMultiCapture(sessionStatus.sessionId)
            closeWS()
            setSessionStatus({ ...st, running: false })
        } catch (err) {
            toast.error("停止抓包失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            stoppingRef.current = false
            setStopping(false)
        }
    }

    const allFilteredSelected =
        filteredClients.length > 0 && filteredClients.every((c) => selectedKeys.has(c.key))

    return (
        <div className="flex flex-col gap-3">
            {/* Port Query + Capture Controls */}
            <Card padding={3}>
                <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                                监听端口
                            </span>
                            <Input
                                type="number"
                                min={1}
                                max={65535}
                                className="h-8 w-28 font-mono text-xs"
                                placeholder="如 5060"
                                value={portInput}
                                disabled={!serverId || isRunning || disabled}
                                onChange={(e) => setPortInput(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                        e.preventDefault()
                                        handleQueryPort()
                                    }
                                }}
                            />
                            <Button
                                size="sm"
                                variant="outline"
                                disabled={!serverId || loadingClients || isRunning || disabled}
                                onClick={() => handleQueryPort()}
                            >
                                {loadingClients ? (
                                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                ) : (
                                    <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                                )}
                                查询客户端
                            </Button>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                                监听网卡
                            </span>
                            <select
                                className="h-8 rounded-md border bg-background px-2 text-xs min-w-[155px]"
                                value={iface}
                                disabled={!env || isRunning || disabled}
                                onChange={(e) => setIface(e.target.value)}
                            >
                                {(env?.interfaces && env.interfaces.length > 0
                                    ? env.interfaces
                                    : [{ name: "any", ip: "全部网卡", state: "UP" }]
                                ).map((ni) => (
                                    <option key={ni.name} value={ni.name}>
                                        {ni.name} {ni.ip && ni.ip !== "-" ? `(${ni.ip})` : ""}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                                匹配粒度
                            </span>
                            <select
                                className="h-8 rounded-md border bg-background px-2 text-xs"
                                value={matchMode}
                                disabled={isRunning || disabled}
                                onChange={(e) =>
                                    setMatchMode(e.target.value as MultiCaptureMatchMode)
                                }
                            >
                                <option value="endpoint">精确连接 (IP:Port 独立文件)</option>
                                <option value="ip">按客户端 IP (同 IP 合并)</option>
                            </select>
                        </div>

                        <div className="ml-auto flex items-center gap-2">
                            {!sessionStatus?.running && !stopping ? (
                                <Button
                                    size="sm"
                                    disabled={
                                        !env ||
                                        !env.hasTcpdump ||
                                        selectedClients.length === 0 ||
                                        starting ||
                                        disabled
                                    }
                                    onClick={() => void handleStartMultiCapture()}
                                >
                                    {starting ? (
                                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                    ) : (
                                        <Play className="h-3.5 w-3.5 mr-1.5" />
                                    )}
                                    开始多选抓包 ({selectedClients.length})
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    variant="destructive"
                                    disabled={stopping}
                                    onClick={() => void handleStopMultiCapture()}
                                >
                                    {stopping ? (
                                        <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                    ) : (
                                        <Square className="h-3.5 w-3.5 mr-1.5" />
                                    )}
                                    {stopping ? "正在停止..." : "停止抓包"}
                                </Button>
                            )}

                            <Button
                                size="sm"
                                variant="outline"
                                disabled={!sessionStatus?.sessionId || !anyExportableFile}
                                onClick={() => {
                                    if (!sessionStatus?.sessionId) return
                                    window.open(
                                        getMultiExportAllUrl(sessionStatus.sessionId),
                                        "_blank",
                                    )
                                }}
                            >
                                <Archive className="h-3.5 w-3.5 mr-1.5" />
                                全部打包下载 (.zip)
                            </Button>
                        </div>
                    </div>

                    {/* Discovered Listening Ports */}
                    {listeningPorts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-muted-foreground mr-1">本机监听 TCP 端口:</span>
                            {listeningPorts.slice(0, 24).map((lp) => {
                                const active = queriedPort === lp.port
                                return (
                                    <button
                                        key={lp.port}
                                        type="button"
                                        disabled={isRunning || loadingClients}
                                        onClick={() => handleQueryPort(lp.port)}
                                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono transition-colors ${
                                            active
                                                ? "border-primary bg-primary text-primary-foreground"
                                                : "border-border bg-muted/40 text-foreground hover:bg-muted"
                                        }`}
                                        title={lp.process ? `${lp.address}:${lp.port} (${lp.process})` : `${lp.address}:${lp.port}`}
                                    >
                                        <span>:{lp.port}</span>
                                        {lp.process && (
                                            <span className="font-sans text-[11px] opacity-80 max-w-[110px] truncate">
                                                {lp.process.replace(/\s*\(pid=\d+\)/, "")}
                                            </span>
                                        )}
                                    </button>
                                )
                            })}
                        </div>
                    )}
                </div>
            </Card>

            {/* Live Multi-Capture Summary Bar */}
            {sessionStatus && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-4">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                            <span
                                className={`h-2 w-2 rounded-full ${
                                    sessionStatus.running
                                        ? "bg-emerald-500 animate-pulse"
                                        : "bg-zinc-400"
                                }`}
                            />
                            {sessionStatus.running ? "正在分流抓包" : "已停止"}
                        </span>
                        <span>
                            目标端口:{" "}
                            <strong className="font-mono text-foreground">
                                :{sessionStatus.port}
                            </strong>
                        </span>
                        <span>
                            独立文件:{" "}
                            <strong className="font-mono text-foreground">
                                {sessionStatus.clients?.length ?? 0}
                            </strong>{" "}
                            个
                        </span>
                        <span>
                            总抓包数:{" "}
                            <strong className="font-mono text-foreground tabular-nums">
                                {sessionStatus.totalPackets}
                            </strong>{" "}
                            包
                        </span>
                        <span>
                            总流量:{" "}
                            <strong className="font-mono text-foreground tabular-nums">
                                {formatBytes(sessionStatus.totalBytes)}
                            </strong>
                        </span>
                        <span>
                            耗时:{" "}
                            <strong className="font-mono text-foreground tabular-nums">
                                {sessionStatus.elapsedSec.toFixed(1)}s
                            </strong>
                        </span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground truncate max-w-md" title={sessionStatus.command}>
                        {sessionStatus.command}
                    </span>
                </div>
            )}

            {/* Client List & Per-Client Live Packet Counters */}
            <Card padding={0}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-foreground">
                            {queriedPort > 0
                                ? `端口 :${queriedPort} 已连接客户端 (${clients.length})`
                                : "TCP 客户端列表"}
                        </span>
                        {sourceTool && (
                            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                数据源: {sourceTool}
                            </span>
                        )}
                        <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs"
                            disabled={filteredClients.length === 0 || isRunning}
                            onClick={() => handleSelectAllFiltered(true)}
                        >
                            全选
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs"
                            disabled={filteredClients.length === 0 || isRunning}
                            onClick={handleSelectEstablished}
                        >
                            仅选 ESTABLISHED
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs"
                            disabled={selectedKeys.size === 0 || isRunning}
                            onClick={() => setSelectedKeys(new Set())}
                        >
                            清空选择
                        </Button>
                    </div>

                    <div className="relative w-60">
                        <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <Input
                            className="h-7 pl-7 text-xs"
                            placeholder="筛选客户端 IP / 端口 / 进程..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                    </div>
                </div>

                {filteredClients.length === 0 ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-12 px-6 text-center text-sm text-muted-foreground">
                        <Network className="h-8 w-8 opacity-40" />
                        <p className="font-medium text-foreground">
                            {loadingClients
                                ? "正在查询目标服务器 TCP 连接..."
                                : queriedPort > 0
                                  ? `端口 :${queriedPort} 暂无活跃 TCP 客户端连接`
                                  : "请输入或点击上方的监听端口，查询已连接的 TCP 客户端"}
                        </p>
                        <p className="text-xs max-w-lg">
                            勾选任意多个 TCP 客户端后点击「开始多选抓包」，后端将实时按客户端分流写入独立的
                            .pcap 文件并实时显示各客户端抓包数。
                        </p>
                    </div>
                ) : (
                    <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                        <table className="w-full text-xs border-collapse min-w-[860px]">
                            <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur border-b text-left text-muted-foreground">
                                <tr>
                                    <th className="py-2 px-3 w-10">
                                        <Checkbox
                                            checked={allFilteredSelected}
                                            disabled={isRunning}
                                            onCheckedChange={(v) => handleSelectAllFiltered(!!v)}
                                            aria-label="Select all clients"
                                        />
                                    </th>
                                    <th className="py-2 px-3">客户端 (Remote)</th>
                                    <th className="py-2 px-3">服务端 (Local)</th>
                                    <th className="py-2 px-3 w-28">状态</th>
                                    <th className="py-2 px-3">进程</th>
                                    <th className="py-2 px-3 text-right w-28">实时抓包数</th>
                                    <th className="py-2 px-3 text-right w-28">数据量 / 文件</th>
                                    <th className="py-2 px-3">独立 PCAP 文件</th>
                                    <th className="py-2 px-3 text-right w-28">操作</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredClients.map((c) => {
                                    const checked = selectedKeys.has(c.key)
                                    const tKey = clientTargetKey(c.remoteIp, c.remotePort, matchMode)
                                    const live = liveStatsByKey.get(tKey)
                                    return (
                                        <tr
                                            key={c.key}
                                            onClick={() => toggleClient(c.key)}
                                            className={`border-b border-border/50 transition-colors ${
                                                isRunning ? "" : "cursor-pointer hover:bg-muted/50"
                                            } ${checked ? "bg-primary/5" : ""}`}
                                        >
                                            <td
                                                className="py-2 px-3"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <Checkbox
                                                    checked={checked}
                                                    disabled={isRunning}
                                                    onCheckedChange={() => toggleClient(c.key)}
                                                    aria-label={`Select ${c.remoteIp}:${c.remotePort}`}
                                                />
                                            </td>
                                            <td className="py-2 px-3 font-mono font-medium text-foreground">
                                                {c.remoteIp}:{c.remotePort}
                                            </td>
                                            <td className="py-2 px-3 font-mono text-muted-foreground">
                                                {c.localAddr}:{c.localPort}
                                            </td>
                                            <td className="py-2 px-3">
                                                <span
                                                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${stateBadgeClass(c.state)}`}
                                                >
                                                    {c.state}
                                                </span>
                                            </td>
                                            <td
                                                className="py-2 px-3 text-muted-foreground max-w-[160px] truncate"
                                                title={c.process || "-"}
                                            >
                                                {c.process || "-"}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                                                {live ? (
                                                    <div className="flex flex-col items-end">
                                                        <span className="font-semibold text-foreground text-sm">
                                                            {live.packets.toLocaleString()}
                                                        </span>
                                                        {live.packetsPerSec > 0 && (
                                                            <span className="text-[10px] text-muted-foreground">
                                                                {live.packetsPerSec.toFixed(1)} pkt/s
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <span className="text-muted-foreground">-</span>
                                                )}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-muted-foreground">
                                                {live ? (
                                                    <div className="flex flex-col items-end">
                                                        <span className="text-foreground">
                                                            {formatBytes(live.bytes)}
                                                        </span>
                                                        <span className="text-[10px]">
                                                            file {formatBytes(live.fileSize)}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    "-"
                                                )}
                                            </td>
                                            <td className="py-2 px-3 font-mono text-[11px] text-muted-foreground max-w-[210px] truncate">
                                                {live ? live.fileName : "-"}
                                            </td>
                                            <td
                                                className="py-2 px-3 text-right"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-7 px-2 text-xs"
                                                    disabled={
                                                        !sessionStatus?.sessionId ||
                                                        !live ||
                                                        live.packets === 0
                                                    }
                                                    onClick={() => {
                                                        if (!sessionStatus?.sessionId || !live) {
                                                            return
                                                        }
                                                        window.open(
                                                            getMultiClientExportUrl(
                                                                sessionStatus.sessionId,
                                                                live.key,
                                                            ),
                                                            "_blank",
                                                        )
                                                    }}
                                                >
                                                    <FileDown className="h-3.5 w-3.5 mr-1" />
                                                    下载 PCAP
                                                </Button>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>
        </div>
    )
}
