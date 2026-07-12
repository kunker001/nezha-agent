import { createFM } from "@/api/fm"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import useTerminal from "@/hooks/useTerminal"
import { cn, sleep } from "@/lib/utils"
import { ModelCreateFMResponse } from "@/types"
import { AttachAddon } from "@xterm/addon-attach"
import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import "@xterm/xterm/css/xterm.css"
import { Bot, Terminal as TerminalIcon } from "lucide-react"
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
import { useParams } from "react-router-dom"
import { toast } from "sonner"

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

                wsRef.current?.send(msg)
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
            if (!terminal || !navigator.clipboard) return

            try {
                if (terminal.hasSelection()) {
                    await navigator.clipboard.writeText(terminal.getSelection())
                    terminal.clearSelection()
                    return
                }
                const text = await navigator.clipboard.readText()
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

export const TerminalPage = () => {
    const { id } = useParams<{ id: string }>()
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const terminal = useTerminal(id ? parseInt(id) : undefined)
    const terminalIdRef = useRef<HTMLDivElement>(null)

    const [fmSession, setFMSession] = useState<ModelCreateFMResponse | null>(null)
    const [fmInit, setFMInit] = useState(false)
    const [fmLoading, setFMLoading] = useState(false)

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

    return (
        <div className="flex h-full min-h-0 flex-col px-4 md:px-8">
            <div className="flex shrink-0 flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mt-6 mb-4">
                <h1 className="text-3xl font-bold tracking-tight">{`Terminal (${id})`}</h1>
                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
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

            <AlertDialog open={open} onOpenChange={setOpen}>
                <AlertDialogContent className="sm:max-w-lg">
                    <AlertDialogHeader>
                        <AlertDialogTitle>Session completed</AlertDialogTitle>
                        <AlertDialogDescription>
                            You may close this window now.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogAction asChild>
                            <Button onClick={window.close}>Close</Button>
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}

export const TerminalButton = ({ id, menuItem = false }: { id: number; menuItem?: boolean }) => {
    const { t } = useTranslation()
    const handleOpenNewTab = () => {
        window.open(`/dashboard/terminal/${id}`, "_blank")
    }

    if (menuItem) {
        return (
            <button
                type="button"
                onClick={handleOpenNewTab}
                className="flex w-full items-center text-sm px-2 py-2 hover:bg-accent hover:text-accent-foreground"
            >
                <TerminalIcon className="h-4 w-4 mr-2" />
                <span>{t("Terminal")}</span>
            </button>
        )
    }

    return <IconButton variant="outline" icon="terminal" onClick={handleOpenNewTab} />
}

export const AIOpsTerminalButton = ({
    id,
    menuItem = false,
}: {
    id: number
    menuItem?: boolean
}) => {
    const { t } = useTranslation()
    const handleOpenNewTab = () => {
        window.open(`/dashboard/terminal/ai?server_id=${id}`, "_blank")
    }

    if (menuItem) {
        return (
            <button
                type="button"
                onClick={handleOpenNewTab}
                className="flex w-full items-center text-sm px-2 py-2 hover:bg-accent hover:text-accent-foreground"
            >
                <Bot className="h-4 w-4 mr-2" />
                <span>{t("AIOps")}</span>
            </button>
        )
    }

    return (
        <Button variant="outline" size="icon" onClick={handleOpenNewTab}>
            <Bot className="h-4 w-4" />
        </Button>
    )
}
