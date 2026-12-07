import { Card } from "@astryxdesign/core/Card"
import { Heading } from "@astryxdesign/core/Heading"
import { swrFetcher } from "@/api/api"
import {
    clearCaptureSession,
    detectCaptureEnv,
    getCaptureExportUrl,
    getCapturePacketDetail,
    installCaptureTcpdump,
    startCapture,
    stopCaptureSession,
} from "@/api/capture"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TCPClientMultiCapture } from "@/components/tcp-client-multi-capture"
import { isServerOnline, sortServersOnlineFirst } from "@/lib/server-status"
import { ModelServer } from "@/types"
import {
    CaptureServerEnvInfo,
    CaptureStats,
    CaptureWSMessage,
    HexLine,
    PacketDetail,
    PacketSummary,
} from "@/types/capture"
import {
    AlertTriangle,
    ChevronDown,
    ChevronRight,
    Download,
    FileDown,
    Filter,
    Loader2,
    Network,
    Play,
    Radar,
    RefreshCw,
    Search,
    Square,
    Trash2,
} from "lucide-react"
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

const MAX_UI_PACKETS = 5000
const UI_FLUSH_INTERVAL_MS = 180
const PACKET_ROW_HEIGHT = 28
const PACKET_VIEWPORT_HEIGHT = 360
const PACKET_OVERSCAN = 14
const HEX_LINE_HEIGHT = 20
const HEX_VIEWPORT_HEIGHT = 260
const HEX_OVERSCAN = 12

interface IndexedPacket extends PacketSummary {
    _search: string
}

function indexPacket(p: PacketSummary): IndexedPacket {
    const channels = p.gbChannelIds && p.gbChannelIds.length > 0 ? p.gbChannelIds.join(" ") : ""
    return {
        ...p,
        _search: `${p.no} ${p.srcAddr} ${p.dstAddr} ${p.protocol} ${p.info} ${p.sipMsgType || ""} ${p.gbCmdType || ""} ${channels}`.toLowerCase(),
    }
}

const FILTER_PRESETS = [
    { label: "全部流量", value: "" },
    { label: "SIP (5060/5061)", value: "port 5060 or port 5061" },
    { label: "HTTP / HTTPS", value: "tcp port 80 or tcp port 443" },
    { label: "DNS", value: "port 53" },
    { label: "ICMP (Ping)", value: "icmp" },
    { label: "TCP SYN", value: "tcp[tcpflags] & tcp-syn != 0" },
    { label: "ARP", value: "arp" },
]

const SIP_MSG_TYPE_GROUPS = [
    {
        label: "SIP 请求方法",
        options: [
            { value: "REGISTER", label: "REGISTER (注册)" },
            { value: "INVITE", label: "INVITE (点播/呼叫)" },
            { value: "ACK", label: "ACK (确认)" },
            { value: "BYE", label: "BYE (停播/挂断)" },
            { value: "CANCEL", label: "CANCEL (取消)" },
            { value: "MESSAGE", label: "MESSAGE (国标信令)" },
            { value: "INFO", label: "INFO (回放控制)" },
            { value: "SUBSCRIBE", label: "SUBSCRIBE (订阅)" },
            { value: "NOTIFY", label: "NOTIFY (通知)" },
            { value: "OPTIONS", label: "OPTIONS (能力查询)" },
        ],
    },
    {
        label: "SIP 响应状态",
        options: [
            { value: "RESPONSE", label: "全部响应 (1xx-6xx)" },
            { value: "200", label: "200 OK" },
            { value: "1xx", label: "1xx 临时响应" },
            { value: "2xx", label: "2xx 成功响应" },
            { value: "4xx", label: "4xx 客户端错误" },
            { value: "5xx", label: "5xx 服务端错误" },
        ],
    },
    {
        label: "GB28181 信令 (CmdType)",
        options: [
            { value: "GB:Keepalive", label: "Keepalive (心跳)" },
            { value: "GB:Catalog", label: "Catalog (目录)" },
            { value: "GB:DeviceInfo", label: "DeviceInfo (设备信息)" },
            { value: "GB:DeviceStatus", label: "DeviceStatus (设备状态)" },
            { value: "GB:RecordInfo", label: "RecordInfo (录像查询)" },
            { value: "GB:DeviceControl", label: "DeviceControl (设备控制)" },
            { value: "GB:Alarm", label: "Alarm (报警通知)" },
            { value: "GB:MediaStatus", label: "MediaStatus (媒体状态)" },
            { value: "GB:Broadcast", label: "Broadcast (语音广播)" },
            { value: "GB:MobilePosition", label: "MobilePosition (移动位置)" },
        ],
    },
]

const EMPTY_STATS: CaptureStats = {
    running: false,
    totalPackets: 0,
    totalBytes: 0,
    elapsedSec: 0,
    packetsPerSec: 0,
    bytesPerSec: 0,
    protocols: {},
    command: "",
}

function matchSipMsgType(p: PacketSummary, filterVal: string): boolean {
    const f = filterVal.trim().toUpperCase()
    if (!f) return true
    if (p.protocol !== "SIP") return false
    const sipType = (p.sipMsgType || "").toUpperCase()
    const cmdType = (p.gbCmdType || "").toUpperCase()
    if (f.startsWith("GB:")) {
        return cmdType === f.slice(3)
    }
    if (f === "RESPONSE" || f === "SIP_RESPONSE") {
        return /^[1-6]/.test(sipType)
    }
    if (/^[1-6]XX$/.test(f)) {
        return sipType.length >= 3 && sipType[0] === f[0]
    }
    if (/^[1-6]\d\d$/.test(f)) {
        return sipType.startsWith(f)
    }
    return sipType === f || (cmdType !== "" && cmdType === f)
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function protocolBadgeClass(proto: string): string {
    switch (proto) {
        case "SIP":
        case "HTTP":
        case "TLS":
            return "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/20"
        case "DNS":
        case "UDP":
            return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
        case "ICMP":
        case "ICMPv6":
        case "ARP":
            return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/20"
        default:
            return "bg-muted text-muted-foreground border-border"
    }
}

interface PacketRowProps {
    packet: PacketSummary
    selected: boolean
    onSelect: (no: number) => void
}

const PacketRow = memo(function PacketRow({ packet, selected, onSelect }: PacketRowProps) {
    return (
        <tr
            style={{ height: PACKET_ROW_HEIGHT }}
            onClick={() => onSelect(packet.no)}
            className={`cursor-pointer border-b border-border/50 hover:bg-muted/60 ${
                selected ? "bg-primary/10" : ""
            }`}
        >
            <td className="py-0 px-2.5 font-mono text-muted-foreground truncate">{packet.no}</td>
            <td className="py-0 px-2.5 font-mono whitespace-nowrap truncate">{packet.timestamp}</td>
            <td className="py-0 px-2.5 font-mono truncate" title={packet.srcAddr}>
                {packet.srcAddr}
            </td>
            <td className="py-0 px-2.5 font-mono truncate" title={packet.dstAddr}>
                {packet.dstAddr}
            </td>
            <td className="py-0 px-2.5">
                <span
                    className={`inline-flex items-center rounded border px-1.5 py-0 text-[11px] font-medium ${protocolBadgeClass(packet.protocol)}`}
                >
                    {packet.protocol}
                </span>
            </td>
            <td className="py-0 px-2.5 font-mono truncate">{packet.length}</td>
            <td className="py-0 px-2.5 truncate" title={packet.info}>
                {packet.info}
            </td>
        </tr>
    )
})

interface VirtualHexDumpProps {
    lines: HexLine[]
}

const VirtualHexDump = memo(function VirtualHexDump({ lines }: VirtualHexDumpProps) {
    const [scrollTop, setScrollTop] = useState(0)
    const containerRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
        setScrollTop(0)
        if (containerRef.current) {
            containerRef.current.scrollTop = 0
        }
    }, [lines])

    const total = lines.length
    const startIdx = Math.max(0, Math.floor(scrollTop / HEX_LINE_HEIGHT) - HEX_OVERSCAN)
    const endIdx = Math.min(
        total,
        Math.ceil((scrollTop + HEX_VIEWPORT_HEIGHT) / HEX_LINE_HEIGHT) + HEX_OVERSCAN,
    )
    const topPad = startIdx * HEX_LINE_HEIGHT
    const bottomPad = Math.max(0, (total - endIdx) * HEX_LINE_HEIGHT)
    const visibleLines = lines.slice(startIdx, endIdx)

    return (
        <div
            ref={containerRef}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="h-[260px] overflow-auto p-2.5 font-mono text-[11px] leading-5"
        >
            {topPad > 0 && <div style={{ height: topPad }} />}
            {visibleLines.map((line) => (
                <div
                    key={line.offset}
                    style={{ height: HEX_LINE_HEIGHT }}
                    className="flex gap-3 whitespace-pre hover:bg-muted/50 px-1 rounded items-center"
                >
                    <span className="text-muted-foreground select-none">{line.offset}</span>
                    <span className="text-foreground">{line.hex}</span>
                    <span className="text-emerald-600 dark:text-emerald-400">{line.ascii}</span>
                </div>
            ))}
            {bottomPad > 0 && <div style={{ height: bottomPad }} />}
        </div>
    )
})

interface PacketDissectionPanelProps {
    packetDetail: PacketDetail | null
    loadingDetail: boolean
}

const PacketDissectionPanel = memo(function PacketDissectionPanel({
    packetDetail,
    loadingDetail,
}: PacketDissectionPanelProps) {
    const [expandedLayers, setExpandedLayers] = useState<Record<number, boolean>>({
        0: true,
        1: false,
        2: true,
        3: true,
        4: true,
    })

    const toggleLayer = useCallback((idx: number) => {
        setExpandedLayers((prev) => ({ ...prev, [idx]: !(prev[idx] ?? true) }))
    }, [])

    if (!packetDetail && !loadingDetail) return null

    return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-md border bg-card flex flex-col overflow-hidden">
                <div className="flex items-center justify-between border-b bg-muted/30 px-3 py-2 text-xs font-medium">
                    <span>
                        协议层级解析 {packetDetail ? `— 帧 #${packetDetail.summary.no}` : ""}
                    </span>
                    <div className="flex items-center gap-2">
                        {loadingDetail && packetDetail && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                        )}
                        {packetDetail && (
                            <span className="font-mono text-muted-foreground">
                                {packetDetail.rawLen} bytes
                            </span>
                        )}
                    </div>
                </div>
                <div className="h-[260px] overflow-auto p-2 text-xs">
                    {loadingDetail && !packetDetail ? (
                        <div className="flex h-full items-center justify-center text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin mr-2" />
                            正在解析报文...
                        </div>
                    ) : (
                        packetDetail?.layers.map((layer, idx) => {
                            const open = expandedLayers[idx] ?? true
                            return (
                                <div key={idx} className="mb-1.5 rounded border border-border/60">
                                    <button
                                        type="button"
                                        onClick={() => toggleLayer(idx)}
                                        className="flex w-full items-center gap-1.5 bg-muted/40 px-2 py-1 text-left font-medium hover:bg-muted/70"
                                    >
                                        {open ? (
                                            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                                        ) : (
                                            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                                        )}
                                        <span>{layer.name}</span>
                                        <span className="ml-1 truncate font-normal text-muted-foreground">
                                            {layer.summary}
                                        </span>
                                    </button>
                                    {open && (
                                        <div className="divide-y divide-border/40 px-2.5 py-1">
                                            {layer.fields.map((f, fIdx) => (
                                                <div key={fIdx} className="flex gap-2 py-0.5">
                                                    <span className="w-36 shrink-0 text-muted-foreground">
                                                        {f.key}
                                                    </span>
                                                    <span className="font-mono break-all text-foreground">
                                                        {f.value}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )
                        })
                    )}
                </div>
            </div>

            <div className="rounded-md border bg-card flex flex-col overflow-hidden">
                <div className="flex items-center justify-between border-b bg-muted/30 px-3 py-2 text-xs font-medium">
                    <span>十六进制 / ASCII 原始报文</span>
                    {packetDetail && (
                        <span className="font-mono text-muted-foreground">
                            {packetDetail.summary.protocol}
                        </span>
                    )}
                </div>
                {packetDetail ? (
                    <VirtualHexDump lines={packetDetail.hexDump} />
                ) : (
                    <div className="h-[260px] flex items-center justify-center text-xs text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        正在加载原始字节...
                    </div>
                )}
            </div>
        </div>
    )
})

export default function CapturePage() {
    const { t } = useTranslation()
    const { data: servers } = useSWR<ModelServer[]>("/api/v1/server", swrFetcher, {
        revalidateOnFocus: false,
    })
    const [searchParams, setSearchParams] = useSearchParams()

    const sortedServers = useMemo(() => sortServersOnlineFirst(servers ?? []), [servers])

    const initialServerId = Number(searchParams.get("serverId") || 0)
    const [selectedServerId, setSelectedServerId] = useState<number>(initialServerId)
    const [activeTab, setActiveTab] = useState<"live" | "tcp-clients">(
        searchParams.get("tab") === "tcp-clients" ? "tcp-clients" : "live",
    )
    const [multiCaptureRunning, setMultiCaptureRunning] = useState(false)
    const [env, setEnv] = useState<CaptureServerEnvInfo | null>(null)
    const [detectingEnv, setDetectingEnv] = useState(false)
    const [installingTcpdump, setInstallingTcpdump] = useState(false)

    // Capture form state
    const [iface, setIface] = useState("any")
    const [srcIp, setSrcIp] = useState("")
    const [dstIp, setDstIp] = useState("")
    const [gbChannelId, setGbChannelId] = useState("")
    const [sipMsgType, setSipMsgType] = useState("")
    const [filter, setFilter] = useState("")
    const [maxPackets, setMaxPackets] = useState(0)
    const [excludeSsh, setExcludeSsh] = useState(true)

    // Session & packet state
    const [sessionId, setSessionId] = useState<string>("")
    const [starting, setStarting] = useState(false)
    const [stopping, setStopping] = useState(false)
    const [packets, setPackets] = useState<IndexedPacket[]>([])
    const [stats, setStats] = useState<CaptureStats>(EMPTY_STATS)
    const [selectedNo, setSelectedNo] = useState<number | null>(null)
    const [packetDetail, setPacketDetail] = useState<PacketDetail | null>(null)
    const [loadingDetail, setLoadingDetail] = useState(false)
    const [autoScroll, setAutoScroll] = useState(false)

    // Display filters (deferred so typing never stutters under live capture)
    const [displaySearch, setDisplaySearch] = useState("")
    const [displaySipType, setDisplaySipType] = useState("")
    const deferredSearch = useDeferredValue(displaySearch)
    const deferredSipType = useDeferredValue(displaySipType)

    // Virtual table scroll state
    const [tableScrollTop, setTableScrollTop] = useState(0)
    const tableScrollRef = useRef<HTMLDivElement | null>(null)
    const scrollRafRef = useRef<number | null>(null)

    // Refs for zero-jank WS buffering & anti-duplicate-click locks
    const wsRef = useRef<WebSocket | null>(null)
    const flushTimerRef = useRef<number | null>(null)
    const pendingPacketsRef = useRef<IndexedPacket[]>([])
    const pendingStatsRef = useRef<CaptureStats | null>(null)
    const stoppingRef = useRef(false)
    const startingRef = useRef(false)
    const sessionIdRef = useRef("")
    sessionIdRef.current = sessionId

    const stopFlushTimer = useCallback(() => {
        if (flushTimerRef.current !== null) {
            window.clearInterval(flushTimerRef.current)
            flushTimerRef.current = null
        }
    }, [])

    const flushPendingToUI = useCallback(() => {
        const queuedPackets = pendingPacketsRef.current
        const queuedStats = pendingStatsRef.current
        if (queuedPackets.length === 0 && !queuedStats) {
            return
        }
        pendingPacketsRef.current = []
        pendingStatsRef.current = null

        if (queuedPackets.length > 0) {
            setPackets((prev) => {
                if (queuedPackets.length >= MAX_UI_PACKETS) {
                    return queuedPackets.slice(queuedPackets.length - MAX_UI_PACKETS)
                }
                const combinedLen = prev.length + queuedPackets.length
                if (combinedLen <= MAX_UI_PACKETS) {
                    return prev.concat(queuedPackets)
                }
                const keepFromPrev = MAX_UI_PACKETS - queuedPackets.length
                return prev.slice(prev.length - keepFromPrev).concat(queuedPackets)
            })
        }
        if (queuedStats) {
            setStats(queuedStats)
        }
    }, [])

    const closeWS = useCallback(() => {
        stopFlushTimer()
        pendingPacketsRef.current = []
        pendingStatsRef.current = null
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
    }, [stopFlushTimer])

    useEffect(() => {
        return () => {
            closeWS()
            if (scrollRafRef.current !== null) {
                window.cancelAnimationFrame(scrollRafRef.current)
            }
        }
    }, [closeWS])

    const runDetectEnv = useCallback(
        async (serverId: number) => {
            if (!serverId) return
            setDetectingEnv(true)
            try {
                const info = await detectCaptureEnv(serverId)
                setEnv(info)
                setIface("any")
            } catch (err) {
                setEnv(null)
                toast.error(t("Error"), {
                    description: err instanceof Error ? err.message : String(err),
                })
            } finally {
                setDetectingEnv(false)
            }
        },
        [t],
    )

    // Auto-select first online server if none specified
    useEffect(() => {
        if (selectedServerId === 0 && sortedServers.length > 0) {
            const online = sortedServers.find((s) => isServerOnline(s)) ?? sortedServers[0]
            if (online) {
                setSelectedServerId(online.id)
            }
        }
    }, [selectedServerId, sortedServers])

    // Detect environment whenever selectedServerId changes
    useEffect(() => {
        if (selectedServerId > 0) {
            const currentParam = Number(searchParams.get("serverId") || 0)
            if (currentParam !== selectedServerId) {
                const next = new URLSearchParams(searchParams)
                next.set("serverId", String(selectedServerId))
                setSearchParams(next, { replace: true })
            }
            void runDetectEnv(selectedServerId)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedServerId])

    const handleInstallTcpdump = async () => {
        if (!selectedServerId) return
        setInstallingTcpdump(true)
        try {
            const updated = await installCaptureTcpdump(selectedServerId, env?.matchedPackageId)
            setEnv(updated)
            toast.success("tcpdump 离线安装成功", {
                description: `${updated.tcpdumpPath} (${updated.tcpdumpVersion || "ready"})`,
            })
        } catch (err) {
            toast.error("tcpdump 离线安装失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setInstallingTcpdump(false)
        }
    }

    const connectCaptureWS = useCallback(
        (sid: string) => {
            closeWS()
            const wsUrl = new URL(`/api/v1/ws/capture/${sid}`, window.location.origin)
            wsUrl.protocol = wsUrl.protocol.replace("http", "ws")
            const ws = new WebSocket(wsUrl)
            wsRef.current = ws

            flushTimerRef.current = window.setInterval(flushPendingToUI, UI_FLUSH_INTERVAL_MS)

            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(String(ev.data)) as CaptureWSMessage
                    if (msg.type === "packets") {
                        // Once user initiates stop, discard queued live packet bursts so UI stops instantaneously
                        if (stoppingRef.current) return
                        if (Array.isArray(msg.data) && msg.data.length > 0) {
                            const rawBatch = msg.data as PacketSummary[]
                            const sliceStart = Math.max(0, rawBatch.length - MAX_UI_PACKETS)
                            for (let i = sliceStart; i < rawBatch.length; i++) {
                                pendingPacketsRef.current.push(indexPacket(rawBatch[i]))
                            }
                            if (pendingPacketsRef.current.length > MAX_UI_PACKETS) {
                                pendingPacketsRef.current = pendingPacketsRef.current.slice(
                                    pendingPacketsRef.current.length - MAX_UI_PACKETS,
                                )
                            }
                        }
                        if (msg.stats) {
                            pendingStatsRef.current = msg.stats
                        }
                    } else if (msg.type === "stats" && msg.data) {
                        const incomingStats = msg.data as CaptureStats
                        if (stoppingRef.current && incomingStats.running) return
                        pendingStatsRef.current = incomingStats
                    } else if (msg.type === "stopped") {
                        flushPendingToUI()
                        stopFlushTimer()
                        stoppingRef.current = false
                        setStopping(false)
                        if (msg.data) {
                            setStats({ ...(msg.data as CaptureStats), running: false })
                        } else {
                            setStats((prev) => ({ ...prev, running: false }))
                        }
                        if (msg.error) {
                            toast.error("抓包异常停止", { description: msg.error })
                        }
                    }
                } catch {
                    // ignore malformed frame
                }
            }

            ws.onerror = () => {
                if (!stoppingRef.current) {
                    toast.error("抓包 WebSocket 连接异常")
                }
            }
        },
        [closeWS, flushPendingToUI, stopFlushTimer],
    )

    const handleStart = async () => {
        if (!selectedServerId || startingRef.current || stoppingRef.current) return
        startingRef.current = true
        stoppingRef.current = false
        setStarting(true)
        setStopping(false)
        setPackets([])
        setTableScrollTop(0)
        if (tableScrollRef.current) {
            tableScrollRef.current.scrollTop = 0
        }
        setSelectedNo(null)
        setPacketDetail(null)
        setStats({ ...EMPTY_STATS, running: true })
        try {
            const resp = await startCapture({
                serverId: selectedServerId,
                interface: iface || "any",
                srcIp: srcIp.trim(),
                dstIp: dstIp.trim(),
                filter: filter.trim(),
                gbChannelId: gbChannelId.trim(),
                sipMsgType: sipMsgType.trim(),
                maxPackets: Number(maxPackets) || 0,
                snaplen: 0,
                excludeSsh,
                promiscuous: true,
            })
            setSessionId(resp.sessionId)
            setStats((prev) => ({
                ...prev,
                sessionId: resp.sessionId,
                command: resp.command,
                running: true,
            }))
            connectCaptureWS(resp.sessionId)
            toast.success("已开始实时抓包", { description: resp.command })
        } catch (err) {
            setStats(EMPTY_STATS)
            toast.error("启动抓包失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            startingRef.current = false
            setStarting(false)
        }
    }

    const handleStop = async () => {
        if (!sessionId || stoppingRef.current) return
        stoppingRef.current = true
        setStopping(true)
        // Flush already-received packets once, then block further live WS floods immediately
        flushPendingToUI()
        stopFlushTimer()
        try {
            const st = await stopCaptureSession(sessionId)
            closeWS()
            setStats({ ...st, running: false })
        } catch (err) {
            toast.error("停止抓包失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            stoppingRef.current = false
            setStopping(false)
        }
    }

    const handleClear = async () => {
        pendingPacketsRef.current = []
        setPackets([])
        setTableScrollTop(0)
        if (tableScrollRef.current) {
            tableScrollRef.current.scrollTop = 0
        }
        setSelectedNo(null)
        setPacketDetail(null)
        if (sessionId) {
            try {
                await clearCaptureSession(sessionId)
            } catch {
                // ignore
            }
        }
    }

    const handleExport = () => {
        if (!sessionId || (packets.length === 0 && stats.totalPackets === 0)) return
        window.open(getCaptureExportUrl(sessionId), "_blank")
    }

    const handleSelectPacket = useCallback(async (no: number) => {
        setAutoScroll(false)
        setSelectedNo(no)
        const sid = sessionIdRef.current
        if (!sid) return
        setLoadingDetail(true)
        try {
            const detail = await getCapturePacketDetail(sid, no)
            setPacketDetail(detail)
        } catch (err) {
            toast.error("解析报文详情失败", {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setLoadingDetail(false)
        }
    }, [])

    const filteredPackets = useMemo(() => {
        const q = deferredSearch.trim().toLowerCase()
        const sipFilter = deferredSipType.trim()
        if (!q && !sipFilter) return packets
        return packets.filter((p) => {
            if (sipFilter && !matchSipMsgType(p, sipFilter)) return false
            if (!q) return true
            return p._search.includes(q)
        })
    }, [packets, deferredSearch, deferredSipType])

    // Auto-scroll to latest packet when enabled
    useEffect(() => {
        if (!autoScroll || !tableScrollRef.current) return
        const el = tableScrollRef.current
        const targetTop = Math.max(0, filteredPackets.length * PACKET_ROW_HEIGHT - el.clientHeight)
        el.scrollTop = targetTop
        setTableScrollTop(targetTop)
    }, [autoScroll, filteredPackets.length])

    const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
        const top = e.currentTarget.scrollTop
        if (scrollRafRef.current !== null) {
            window.cancelAnimationFrame(scrollRafRef.current)
        }
        scrollRafRef.current = window.requestAnimationFrame(() => {
            setTableScrollTop(top)
            scrollRafRef.current = null
        })
    }, [])

    const topProtocols = useMemo(
        () =>
            Object.entries(stats.protocols || {})
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5),
        [stats.protocols],
    )

    // Virtual window math for packet rows
    const totalRows = filteredPackets.length
    const startIdx = Math.max(0, Math.floor(tableScrollTop / PACKET_ROW_HEIGHT) - PACKET_OVERSCAN)
    const endIdx = Math.min(
        totalRows,
        Math.ceil((tableScrollTop + PACKET_VIEWPORT_HEIGHT) / PACKET_ROW_HEIGHT) + PACKET_OVERSCAN,
    )
    const topSpacerHeight = startIdx * PACKET_ROW_HEIGHT
    const bottomSpacerHeight = Math.max(0, (totalRows - endIdx) * PACKET_ROW_HEIGHT)
    const visiblePackets = useMemo(
        () => filteredPackets.slice(startIdx, endIdx),
        [filteredPackets, startIdx, endIdx],
    )

    const isBusySession = stats.running || starting || stopping || multiCaptureRunning
    const controlsDisabled = !env || isBusySession || detectingEnv

    const switchTab = (nextTab: "live" | "tcp-clients") => {
        setActiveTab(nextTab)
        const next = new URLSearchParams(searchParams)
        if (selectedServerId > 0) {
            next.set("serverId", String(selectedServerId))
        }
        if (nextTab === "tcp-clients") {
            next.set("tab", "tcp-clients")
        } else {
            next.delete("tab")
        }
        setSearchParams(next, { replace: true })
    }

    return (
        <div className="flex flex-col gap-3 w-full">
            {/* Header + Server Selector */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <Radar className="h-5 w-5 text-primary" />
                    <Heading level={1}>{t("PacketCapture")}</Heading>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">目标服务器</span>
                    <select
                        className="h-9 rounded-md border bg-background px-3 text-sm min-w-[220px]"
                        value={selectedServerId}
                        disabled={isBusySession}
                        onChange={(e) => {
                            const nextId = Number(e.target.value)
                            closeWS()
                            stoppingRef.current = false
                            setStopping(false)
                            setSelectedServerId(nextId)
                            setPackets([])
                            setTableScrollTop(0)
                            setSelectedNo(null)
                            setPacketDetail(null)
                            setSessionId("")
                            setStats(EMPTY_STATS)
                        }}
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
                        disabled={!selectedServerId || detectingEnv || isBusySession}
                        onClick={() => void runDetectEnv(selectedServerId)}
                    >
                        <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${detectingEnv ? "animate-spin" : ""}`} />
                        检测环境
                    </Button>
                </div>
            </div>

            {/* Server Env Info Bar */}
            {env && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    <span>
                        系统：<strong className="text-foreground">{env.osName}</strong> ({env.arch})
                    </span>
                    {env.kernel && (
                        <span>
                            内核：<span className="font-mono text-foreground">{env.kernel}</span>
                        </span>
                    )}
                    <span>
                        权限：
                        <strong className="text-foreground">
                            {env.isRoot ? "root" : env.canSudo ? "sudo" : "普通用户"}
                        </strong>
                    </span>
                    <span>
                        tcpdump：
                        {env.hasTcpdump ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                已就绪 ({env.tcpdumpPath})
                            </span>
                        ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-medium">未安装</span>
                        )}
                    </span>
                </div>
            )}

            {/* Missing tcpdump banner */}
            {env && !env.hasTcpdump && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
                    <div className="flex items-center gap-2.5">
                        <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <div>
                            <strong className="text-foreground">目标服务器未检测到 tcpdump 命令</strong>
                            <span className="ml-2 text-xs text-muted-foreground">
                                已识别架构 {env.arch}（{env.normalizedArch}），可使用内置静态离线包一键部署。
                            </span>
                        </div>
                    </div>
                    <Button
                        size="sm"
                        disabled={installingTcpdump || !env.matchedPackageId}
                        onClick={() => void handleInstallTcpdump()}
                    >
                        {installingTcpdump ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                        ) : (
                            <Download className="h-3.5 w-3.5 mr-1.5" />
                        )}
                        {installingTcpdump ? "正在离线安装..." : "一键离线安装 tcpdump"}
                    </Button>
                </div>
            )}

            {/* Mode Switcher */}
            <div className="flex items-center gap-1 border-b pb-2">
                <button
                    type="button"
                    onClick={() => switchTab("live")}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        activeTab === "live"
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                >
                    <Radar className="h-3.5 w-3.5" />
                    实时抓包
                </button>
                <button
                    type="button"
                    onClick={() => switchTab("tcp-clients")}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        activeTab === "tcp-clients"
                            ? "bg-primary text-primary-foreground"
                            : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                >
                    <Network className="h-3.5 w-3.5" />
                    TCP 客户端多选抓包
                </button>
            </div>

            {activeTab === "tcp-clients" ? (
                <TCPClientMultiCapture
                    serverId={selectedServerId}
                    env={env}
                    disabled={stats.running || starting || stopping || detectingEnv}
                    onRunningChange={setMultiCaptureRunning}
                />
            ) : (
                <>
            {/* Capture Toolbar */}
            <Card padding={3}>
                <div className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">监听网卡</span>
                            <select
                                className="h-8 rounded-md border bg-background px-2 text-xs min-w-[165px]"
                                value={iface}
                                disabled={controlsDisabled}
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
                            <span className="text-xs text-muted-foreground whitespace-nowrap">源 IP</span>
                            <Input
                                className="h-8 w-36 font-mono text-xs"
                                placeholder="如 192.168.1.10"
                                value={srcIp}
                                disabled={controlsDisabled}
                                onChange={(e) => setSrcIp(e.target.value)}
                            />
                        </div>

                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">目的 IP</span>
                            <Input
                                className="h-8 w-36 font-mono text-xs"
                                placeholder="如 10.0.0.5"
                                value={dstIp}
                                disabled={controlsDisabled}
                                onChange={(e) => setDstIp(e.target.value)}
                            />
                        </div>

                        <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                            <Filter className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                            <Input
                                className="h-8 font-mono text-xs"
                                placeholder="BPF 过滤器，例如: port 5060 or tcp port 80"
                                value={filter}
                                disabled={controlsDisabled}
                                onChange={(e) => setFilter(e.target.value)}
                            />
                        </div>

                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">上限</span>
                            <Input
                                type="number"
                                min={0}
                                max={20000}
                                className="h-8 w-20 text-xs"
                                placeholder="不限"
                                value={maxPackets === 0 ? "" : maxPackets}
                                disabled={controlsDisabled}
                                onChange={(e) => setMaxPackets(parseInt(e.target.value, 10) || 0)}
                            />
                        </div>

                        {!stats.running && !stopping ? (
                            <Button
                                size="sm"
                                disabled={!env || !env.hasTcpdump || starting}
                                onClick={() => void handleStart()}
                            >
                                {starting ? (
                                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                                ) : (
                                    <Play className="h-3.5 w-3.5 mr-1.5" />
                                )}
                                {starting ? "正在启动..." : "开始抓包"}
                            </Button>
                        ) : (
                            <Button
                                size="sm"
                                variant="destructive"
                                disabled={stopping}
                                onClick={() => void handleStop()}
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
                            disabled={packets.length === 0 || stopping}
                            onClick={() => void handleClear()}
                        >
                            <Trash2 className="h-3.5 w-3.5 mr-1" />
                            清空
                        </Button>

                        <Button
                            size="sm"
                            variant="outline"
                            disabled={!sessionId || (packets.length === 0 && stats.totalPackets === 0) || stopping}
                            onClick={handleExport}
                        >
                            <FileDown className="h-3.5 w-3.5 mr-1" />
                            导出 PCAP
                        </Button>
                    </div>

                    {/* Second Row: GB28181 / SIP + Quick Presets + Exclude SSH */}
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">国标通道 ID</span>
                            <Input
                                className="h-8 w-52 font-mono text-xs"
                                placeholder="20位通道/设备ID，逗号分隔"
                                value={gbChannelId}
                                disabled={controlsDisabled}
                                onChange={(e) => setGbChannelId(e.target.value)}
                            />
                        </div>

                        <div className="flex items-center gap-1.5">
                            <span className="text-xs text-muted-foreground whitespace-nowrap">SIP 类型</span>
                            <select
                                className="h-8 rounded-md border bg-background px-2 text-xs w-44"
                                value={sipMsgType}
                                disabled={controlsDisabled}
                                onChange={(e) => setSipMsgType(e.target.value)}
                            >
                                <option value="">全部类型 (不限)</option>
                                {SIP_MSG_TYPE_GROUPS.map((g) => (
                                    <optgroup key={g.label} label={g.label}>
                                        {g.options.map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                                {opt.label}
                                            </option>
                                        ))}
                                    </optgroup>
                                ))}
                            </select>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                            <span className="text-xs text-muted-foreground mr-0.5">快捷过滤:</span>
                            {FILTER_PRESETS.map((p) => (
                                <button
                                    key={p.label}
                                    type="button"
                                    disabled={controlsDisabled}
                                    onClick={() => setFilter(p.value)}
                                    className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                                        filter.trim() === p.value
                                            ? "border-primary bg-primary text-primary-foreground"
                                            : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
                                    }`}
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>

                        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={excludeSsh}
                                disabled={isBusySession}
                                onChange={(e) => setExcludeSsh(e.target.checked)}
                            />
                            排除 SSH (22) 流量
                        </label>
                    </div>
                </div>
            </Card>

            {/* Packet Table Panel */}
            <Card padding={0}>
                <div className="flex flex-col overflow-hidden">
                    {/* Metrics + Search Strip */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-3">
                            <span>
                                已捕获 <strong className="font-mono text-foreground">{stats.totalPackets}</strong> 包
                                {stats.totalPackets > packets.length && packets.length >= MAX_UI_PACKETS && (
                                    <span className="ml-1 text-muted-foreground">
                                        (列表保留最新 {MAX_UI_PACKETS})
                                    </span>
                                )}
                            </span>
                            <span>
                                总流量 <strong className="font-mono text-foreground">{formatBytes(stats.totalBytes)}</strong>
                            </span>
                            <span>
                                速率 <strong className="font-mono text-foreground">{stats.packetsPerSec.toFixed(1)}</strong> pkt/s
                            </span>
                            <span>
                                耗时 <strong className="font-mono text-foreground">{stats.elapsedSec.toFixed(1)}s</strong>
                            </span>
                            {topProtocols.map(([proto, count]) => (
                                <span
                                    key={proto}
                                    className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${protocolBadgeClass(proto)}`}
                                >
                                    {proto} {count}
                                </span>
                            ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none mr-1">
                                <input
                                    type="checkbox"
                                    checked={autoScroll}
                                    onChange={(e) => setAutoScroll(e.target.checked)}
                                />
                                跟踪最新
                            </label>

                            <select
                                className="h-7 rounded-md border bg-background px-2 text-xs w-40"
                                value={displaySipType}
                                onChange={(e) => setDisplaySipType(e.target.value)}
                            >
                                <option value="">列表: 全部 SIP 类型</option>
                                {SIP_MSG_TYPE_GROUPS.map((g) => (
                                    <optgroup key={g.label} label={g.label}>
                                        {g.options.map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                                {opt.label}
                                            </option>
                                        ))}
                                    </optgroup>
                                ))}
                            </select>

                            <div className="relative w-56">
                                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <Input
                                    className="h-7 pl-7 text-xs"
                                    placeholder="筛选 IP / 通道ID / 协议 / 摘要..."
                                    value={displaySearch}
                                    onChange={(e) => setDisplaySearch(e.target.value)}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Virtualized Packet Rows */}
                    <div
                        ref={tableScrollRef}
                        onScroll={handleTableScroll}
                        style={{ height: PACKET_VIEWPORT_HEIGHT }}
                        className="overflow-auto"
                    >
                        {filteredPackets.length === 0 ? (
                            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                                <Radar
                                    className={`h-8 w-8 opacity-40 ${
                                        stats.running ? "animate-pulse text-primary opacity-80" : ""
                                    }`}
                                />
                                <p className="font-medium text-foreground">
                                    {stopping
                                        ? "正在停止远程抓包会话..."
                                        : stats.running
                                          ? "正在监听远程网络流量..."
                                          : env
                                            ? "已就绪，等待开始抓包"
                                            : "请先选择一台在线 Linux 服务器"}
                                </p>
                                <p className="text-xs max-w-md">
                                    {stats.running
                                        ? stats.command || "tcpdump 正在运行，捕获到匹配报文后将实时显示。"
                                        : "选择监听网卡与过滤条件，点击「开始抓包」即可通过 Agent 实时流式解析报文并支持导出标准 Wireshark .pcap 文件。"}
                                </p>
                            </div>
                        ) : (
                            <table className="w-full table-fixed text-xs border-collapse">
                                <colgroup>
                                    <col className="w-16" />
                                    <col className="w-28" />
                                    <col className="w-44" />
                                    <col className="w-44" />
                                    <col className="w-20" />
                                    <col className="w-16" />
                                    <col />
                                </colgroup>
                                <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur border-b text-left text-muted-foreground">
                                    <tr>
                                        <th className="py-1.5 px-2.5 font-medium">序号</th>
                                        <th className="py-1.5 px-2.5 font-medium">时间</th>
                                        <th className="py-1.5 px-2.5 font-medium">源地址</th>
                                        <th className="py-1.5 px-2.5 font-medium">目的地址</th>
                                        <th className="py-1.5 px-2.5 font-medium">协议</th>
                                        <th className="py-1.5 px-2.5 font-medium">长度</th>
                                        <th className="py-1.5 px-2.5 font-medium">摘要信息</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {topSpacerHeight > 0 && (
                                        <tr aria-hidden="true" style={{ height: topSpacerHeight }}>
                                            <td colSpan={7} className="p-0 border-0" />
                                        </tr>
                                    )}
                                    {visiblePackets.map((p) => (
                                        <PacketRow
                                            key={p.no}
                                            packet={p}
                                            selected={selectedNo === p.no}
                                            onSelect={handleSelectPacket}
                                        />
                                    ))}
                                    {bottomSpacerHeight > 0 && (
                                        <tr aria-hidden="true" style={{ height: bottomSpacerHeight }}>
                                            <td colSpan={7} className="p-0 border-0" />
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        )}
                    </div>
                </div>
            </Card>

            {/* Bottom Packet Dissection & Virtualized Hex Dump */}
            <PacketDissectionPanel packetDetail={packetDetail} loadingDetail={loadingDetail} />
                </>
            )}
        </div>
    )
}
