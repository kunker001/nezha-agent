import { createFM } from "@/api/fm"
import { closeTerminalSession, listTerminalSessions } from "@/api/terminal"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import useTerminal from "@/hooks/useTerminal"
import { cn, sleep } from "@/lib/utils"
import { ModelCreateFMResponse, ModelTerminalSession } from "@/types"
import { AttachAddon } from "@xterm/addon-attach"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import { Clock, List, Plus, Power, Trash2 } from "lucide-react"
import {
    JSX,
    forwardRef,
    useCallback,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
} from "react"
import { useTranslation } from "react-i18next"
import { useNavigate, useParams, useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

import { FMComponent } from "./fm"
import { Button } from "./ui/button"
import { IconButton } from "./xui/icon-button"

interface XtermProps {
    wsUrl: string
    setClose: React.Dispatch<React.SetStateAction<boolean>>
    onConnectionState?: (state: TerminalConnectionState) => void
    externalWrites?: TerminalExternalWrite[]
}
export type TerminalConnectionState = "connecting" | "connected" | "disconnected" | "error"
export type TerminalExternalWrite = { id: string; text: string }

const copyToClipboard = async (text: string) => {
    if (!text) return
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text)
            return
        }
    } catch (error) {
        console.warn("clipboard API copy failed, using browser fallback", error)
    }

    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand("copy")
    textarea.remove()
}

const readFromClipboard = async () => {
    if (!navigator.clipboard?.readText) {
        return window.prompt("Paste into terminal") ?? ""
    }
    try {
        return await navigator.clipboard.readText()
    } catch (error) {
        console.warn("clipboard API paste failed", error)
        // Clipboard reading is blocked on insecure origins and some browsers
        // deny the permission. A prompt still lets the user paste normally.
        return window.prompt("Paste into terminal") ?? ""
    }
}

export const XtermComponent = forwardRef<HTMLDivElement, XtermProps & JSX.IntrinsicElements["div"]>(
    ({ wsUrl, setClose, onConnectionState, externalWrites = [], className, ...props }, ref) => {
        const scrollContainerRef = useRef<HTMLDivElement>(null)
        const terminalIdRef = useRef<HTMLDivElement>(null)
        const terminalRef = useRef<Terminal | null>(null)
        const wsRef = useRef<WebSocket | null>(null)
        const writtenExternalIDsRef = useRef(new Set<string>())

        useImperativeHandle(ref, () => {
            return {
                ...scrollContainerRef.current!,
                async requestFullscreen() {
                    await scrollContainerRef.current?.requestFullscreen()
                },
            }
        }, [])

        const [fitAddon] = useState(() => new FitAddon())
        const sendResize = useRef(false)

        const doResize = useCallback(() => {
            if (!terminalIdRef.current) return

            fitAddon.fit()

            const dimensions = fitAddon.proposeDimensions()

            if (dimensions) {
                const prefix = new Int8Array([1])
                const resizeMessage = new TextEncoder().encode(
                    JSON.stringify({
                        Rows: dimensions.rows,
                        Cols: dimensions.cols,
                    }),
                )

                const msg = new Int8Array(prefix.length + resizeMessage.length)
                msg.set(prefix)
                msg.set(resizeMessage, prefix.length)

                if (wsRef.current?.readyState === WebSocket.OPEN) {
                    wsRef.current.send(msg)
                }
            }
        }, [fitAddon])

        const onResize = useCallback(async () => {
            if (sendResize.current) return

            sendResize.current = true
            try {
                await sleep(1500)
                doResize()
            } catch (error) {
                console.error("resize error", error)
            } finally {
                sendResize.current = false
            }
        }, [doResize])

        useEffect(() => {
            const container = terminalIdRef.current
            if (!container) return

            const terminal = new Terminal({
                cursorBlink: true,
                fontSize: 15,
                fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
                lineHeight: 1.2,
                scrollback: 3000,
                theme: {
                    background: "#0a0a0a",
                    foreground: "#e5e7eb",
                    cursor: "#f8fafc",
                    selectionBackground: "#334155",
                    black: "#000000",
                    red: "#f87171",
                    green: "#34d399",
                    yellow: "#facc15",
                    blue: "#60a5fa",
                    magenta: "#e879f9",
                    cyan: "#22d3ee",
                    white: "#e5e7eb",
                    brightBlack: "#737373",
                    brightRed: "#fca5a5",
                    brightGreen: "#6ee7b7",
                    brightYellow: "#fde047",
                    brightBlue: "#93c5fd",
                    brightMagenta: "#f0abfc",
                    brightCyan: "#67e8f9",
                    brightWhite: "#ffffff",
                },
            })
            // xterm treats Ctrl+C/V as terminal input by default. Keep Ctrl+C
            // available for SIGINT when nothing is selected, but make
            // copy/paste behave like a normal browser terminal.
            terminal.attachCustomKeyEventHandler((event: KeyboardEvent) => {
                const key = event.key.toLowerCase()
                const modifier = event.ctrlKey || event.metaKey
                if (!modifier || event.type !== "keydown") return true

                if (key === "v") {
                    event.preventDefault()
                    void readFromClipboard().then((text) => {
                        if (text) terminal.paste(text)
                    })
                    return false
                }

                if (key === "c" && terminal.hasSelection()) {
                    event.preventDefault()
                    void copyToClipboard(terminal.getSelection()).then(() =>
                        terminal.clearSelection(),
                    )
                    return false
                }

                return true
            })
            writtenExternalIDsRef.current.clear()
            const url = new URL(wsUrl, window.location.origin)
            url.protocol = url.protocol.replace("http", "ws")
            const ws = new WebSocket(url)
            ws.binaryType = "arraybuffer"

            terminalRef.current = terminal
            wsRef.current = ws

            const attachAddon = new AttachAddon(ws)
            terminal.loadAddon(attachAddon)
            terminal.loadAddon(fitAddon)
            terminal.open(container)
            onConnectionState?.("connecting")
            window.addEventListener("resize", onResize)
            const resizeObserver =
                typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onResize)
            resizeObserver?.observe(container)

            ws.onopen = () => {
                onConnectionState?.("connected")
                onResize()
            }
            ws.onclose = () => {
                onConnectionState?.("disconnected")
                terminal.dispose()
                setClose(true)
            }
            ws.onerror = (e) => {
                onConnectionState?.("error")
                console.error(e)
                toast("Websocket error", {
                    description: "View console for details.",
                })
            }

            return () => {
                window.removeEventListener("resize", onResize)
                resizeObserver?.disconnect()
                ws.onopen = null
                ws.onclose = null
                ws.onerror = null
                ws.close()
                terminal.dispose()
                if (wsRef.current === ws) wsRef.current = null
                if (terminalRef.current === terminal) terminalRef.current = null
            }
        }, [fitAddon, onConnectionState, onResize, setClose, wsUrl])

        useEffect(() => {
            const terminal = terminalRef.current
            if (!terminal) return
            for (const item of externalWrites) {
                if (writtenExternalIDsRef.current.has(item.id)) continue
                terminal.write(item.text.replace(/\r?\n/g, "\r\n"))
                writtenExternalIDsRef.current.add(item.id)
            }
        }, [externalWrites, wsUrl])

        const handleContextMenu = async (event: React.MouseEvent<HTMLDivElement>) => {
            event.preventDefault()
            const terminal = terminalRef.current
            if (!terminal) return

            try {
                if (terminal.hasSelection()) {
                    await copyToClipboard(terminal.getSelection())
                    terminal.clearSelection()
                    return
                }
                const text = await readFromClipboard()
                if (text) terminal.paste(text)
            } catch (error) {
                console.error("terminal clipboard error", error)
            }
        }

        return (
            <div
                ref={scrollContainerRef}
                className={cn(className, "overflow-x-auto overflow-y-hidden")}
                onContextMenu={handleContextMenu}
                {...props}
            >
                <div ref={terminalIdRef} className="h-full w-full min-w-[1800px]" />
            </div>
        )
    },
)

export const OnlineSessionsDialog = ({
    open,
    onOpenChange,
    currentSessionId,
    onSelectSession,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    currentSessionId?: string
    onSelectSession: (session: ModelTerminalSession) => void
}) => {
    const { t } = useTranslation()
    const {
        data: sessions,
        mutate,
        isLoading,
    } = useSWR<ModelTerminalSession[]>("/api/v1/terminal/sessions", listTerminalSessions, {
        refreshInterval: 3000,
    })

    const handleCloseSession = async (e: React.MouseEvent, sessionId: string) => {
        e.stopPropagation()
        try {
            await closeTerminalSession(sessionId)
            toast.success(t("CloseSession") || "Session closed")
            mutate()
        } catch (err: any) {
            toast.error(err?.message || "Failed to close session")
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <List className="h-5 w-5" />
                        {t("OnlineSessions")}
                    </DialogTitle>
                    <DialogDescription>
                        {t("OnlineSessionsDesc") ||
                            "Active and holding terminal sessions. Holding sessions automatically close after 5 minutes of inactivity."}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto min-h-0 py-2">
                    {isLoading && !sessions ? (
                        <div className="text-center py-8 text-muted-foreground">
                            {t("Loading")}...
                        </div>
                    ) : !sessions || sessions.length === 0 ? (
                        <div className="text-center py-8 text-muted-foreground">
                            {t("NoData") || "No active sessions"}
                        </div>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>{t("Server") || "Server"}</TableHead>
                                    <TableHead>{t("Session") || "Session ID"}</TableHead>
                                    <TableHead>{t("Status") || "Status"}</TableHead>
                                    <TableHead>{t("CreatedTime") || "Created"}</TableHead>
                                    <TableHead className="text-right">
                                        {t("Actions") || "Actions"}
                                    </TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {sessions.map((s) => {
                                    const isCurrent = s.id === currentSessionId
                                    const remainingSec = Math.max(0, 300 - s.idle_seconds)
                                    const min = Math.floor(remainingSec / 60)
                                    const sec = remainingSec % 60
                                    return (
                                        <TableRow
                                            key={s.id}
                                            className={cn(isCurrent && "bg-muted/50 font-medium")}
                                        >
                                            <TableCell>
                                                <div className="font-semibold">
                                                    {s.server_name || `#${s.server_id}`}
                                                </div>
                                                <div className="text-xs text-muted-foreground">
                                                    ID: {s.server_id}
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <span
                                                    className="font-mono text-xs text-muted-foreground"
                                                    title={s.id}
                                                >
                                                    {s.id.slice(0, 8)}...
                                                </span>
                                            </TableCell>
                                            <TableCell>
                                                {s.is_connected ? (
                                                    <Badge
                                                        variant="default"
                                                        className="bg-emerald-600 hover:bg-emerald-600/90 text-white gap-1"
                                                    >
                                                        <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                                                        {t("Active") || "Connected"}
                                                    </Badge>
                                                ) : (
                                                    <Badge
                                                        variant="secondary"
                                                        className="bg-amber-500/15 text-amber-600 dark:text-amber-400 gap-1 border-amber-500/30"
                                                    >
                                                        <Clock className="h-3 w-3" />
                                                        {t("Idle") || "Holding"} ({min}m {sec}s)
                                                    </Badge>
                                                )}
                                            </TableCell>
                                            <TableCell className="text-xs text-muted-foreground">
                                                {new Date(s.created_at * 1000).toLocaleTimeString()}
                                            </TableCell>
                                            <TableCell className="text-right space-x-2">
                                                <Button
                                                    size="sm"
                                                    variant={isCurrent ? "secondary" : "default"}
                                                    onClick={() => {
                                                        onSelectSession(s)
                                                        onOpenChange(false)
                                                    }}
                                                >
                                                    {isCurrent
                                                        ? t("Current") || "Current"
                                                        : t("ResumeSession") || "Resume"}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="destructive"
                                                    onClick={(e) => handleCloseSession(e, s.id)}
                                                    title={t("CloseSession")}
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </Button>
                                            </TableCell>
                                        </TableRow>
                                    )
                                })}
                            </TableBody>
                        </Table>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}

export const TerminalPage = () => {
    const { id } = useParams<{ id: string }>()
    const [searchParams] = useSearchParams()
    const navigate = useNavigate()
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const [sessionsOpen, setSessionsOpen] = useState(false)

    const serverId = id ? parseInt(id) : undefined
    const requestedSessionId = searchParams.get("session") || undefined

    const [currentSessionId, setCurrentSessionId] = useState<string | undefined>(requestedSessionId)
    const [forceNew, setForceNew] = useState(false)
    const [refreshKey, setRefreshKey] = useState(0)

    const terminal = useTerminal(serverId, refreshKey, forceNew, currentSessionId)
    const terminalIdRef = useRef<HTMLDivElement>(null)

    const [fmSession, setFMSession] = useState<ModelCreateFMResponse | null>(null)
    const [fmInit, setFMInit] = useState(false)
    const [fmLoading, setFMLoading] = useState(false)

    const { data: onlineSessions, mutate: mutateSessions } = useSWR<ModelTerminalSession[]>(
        "/api/v1/terminal/sessions",
        listTerminalSessions,
        { refreshInterval: 4000 },
    )

    useEffect(() => {
        if (terminal?.session_id && terminal.session_id !== currentSessionId) {
            setCurrentSessionId(terminal.session_id)
        }
    }, [terminal?.session_id, currentSessionId])

    useEffect(() => {
        const fetchFM = async () => {
            if (id) {
                try {
                    setFMLoading(true)
                    const createdFM = await createFM(id)
                    setFMSession(createdFM)
                    setFMInit(true)
                } catch (e) {
                    console.error("fetch error", e)
                } finally {
                    setFMLoading(false)
                }
            }
        }
        fetchFM()
    }, [id])

    const handleNewSession = () => {
        setForceNew(true)
        setCurrentSessionId(undefined)
        setRefreshKey((k) => k + 1)
        toast.info(t("NewSession") || "Creating new session...")
    }

    const handleCloseCurrentSession = async () => {
        if (terminal?.session_id) {
            try {
                await closeTerminalSession(terminal.session_id)
                toast.success(t("CloseSession") || "Session closed")
                mutateSessions()
                setOpen(true)
            } catch (err: any) {
                toast.error(err?.message || "Failed to close session")
            }
        }
    }

    const handleSelectSession = (session: ModelTerminalSession) => {
        if (session.server_id === serverId) {
            setForceNew(false)
            setCurrentSessionId(session.id)
            setRefreshKey((k) => k + 1)
        } else {
            navigate(`/dashboard/terminal/${session.server_id}?session=${session.id}`)
        }
    }

    const serverDisplayName = terminal?.server_name

    return (
        <div className="flex h-full min-h-0 flex-col px-4 md:px-8">
            <div className="flex shrink-0 flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mt-6 mb-4">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                        {serverDisplayName ? `${serverDisplayName} (${id})` : `Terminal (${id})`}
                    </h1>
                    {terminal?.session_id && (
                        <Badge
                            variant="outline"
                            className="text-xs font-mono text-muted-foreground w-fit"
                        >
                            {`Session: ${terminal.session_id.slice(0, 8)}`}
                        </Badge>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2 self-end sm:self-auto shrink-0">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSessionsOpen(true)}
                        className="flex items-center gap-1.5"
                    >
                        <List className="h-4 w-4" />
                        {t("OnlineSessions")}
                        {onlineSessions && onlineSessions.length > 0 ? (
                            <Badge variant="secondary" className="ml-1 h-5 px-1.5 text-xs">
                                {onlineSessions.length}
                            </Badge>
                        ) : null}
                    </Button>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={handleNewSession}
                        className="flex items-center gap-1.5"
                        title={t("NewSession")}
                    >
                        <Plus className="h-4 w-4" />
                        {t("NewSession")}
                    </Button>
                    <Button
                        variant="destructive"
                        size="sm"
                        onClick={handleCloseCurrentSession}
                        className="flex items-center gap-1.5"
                        disabled={!terminal?.session_id}
                        title={t("CloseSession")}
                    >
                        <Power className="h-4 w-4" />
                        {t("CloseSession")}
                    </Button>
                    <IconButton
                        icon="expand"
                        onClick={async () => {
                            await terminalIdRef.current?.requestFullscreen()
                        }}
                    />
                </div>
            </div>

            <div
                data-testid="terminal-work-area"
                className="flex flex-1 min-h-0 w-full flex-col gap-6 overflow-y-auto lg:flex-row lg:overflow-hidden"
            >
                {/* Left side: Terminal */}
                <div className="flex min-h-[320px] flex-1 flex-col bg-black rounded-xl border border-border overflow-hidden min-w-0 lg:min-h-0 relative">
                    {terminal?.session_id ? (
                        <XtermComponent
                            key={terminal.session_id}
                            ref={terminalIdRef}
                            className="flex-1 h-full w-full overflow-hidden p-4 bg-black"
                            wsUrl={`/api/v1/ws/terminal/${terminal?.session_id}`}
                            setClose={setOpen}
                        />
                    ) : (
                        <div className="flex items-center justify-center h-full text-muted-foreground p-6">
                            {t("Results.TheServerDoesNotOnline")}
                        </div>
                    )}
                </div>

                {/* Right side: File Manager */}
                <div className="w-full min-h-[320px] lg:min-h-0 lg:w-[400px] shrink-0 flex flex-col bg-card rounded-xl border border-border p-4 shadow-sm min-w-0 overflow-hidden">
                    {fmSession?.session_id && fmInit ? (
                        <FMComponent
                            className="flex flex-col h-full overflow-hidden space-y-4"
                            wsUrl={`/api/v1/ws/file/${fmSession.session_id}`}
                        />
                    ) : fmLoading ? (
                        <div className="flex items-center justify-center h-full text-muted-foreground">
                            {t("Loading")}...
                        </div>
                    ) : (
                        <div className="flex items-center justify-center h-full text-muted-foreground p-6 text-center">
                            {t("Results.TheServerDoesNotOnline")}
                        </div>
                    )}
                </div>
            </div>

            <OnlineSessionsDialog
                open={sessionsOpen}
                onOpenChange={setSessionsOpen}
                currentSessionId={terminal?.session_id}
                onSelectSession={handleSelectSession}
            />

            <AlertDialog open={open} onOpenChange={setOpen}>
                <AlertDialogContent className="sm:max-w-lg">
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t("SessionCompleted") || "Session completed"}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t("SessionCompletedDesc") ||
                                "You may close this window or start a new session."}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="flex gap-2">
                        <Button
                            variant="outline"
                            onClick={() => {
                                setOpen(false)
                                handleNewSession()
                            }}
                        >
                            {t("NewSession")}
                        </Button>
                        <AlertDialogAction asChild>
                            <Button onClick={window.close}>{t("Close") || "Close"}</Button>
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
