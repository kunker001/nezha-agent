import { ChevronRight, LoaderCircle } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

interface ThinkingBlockProps {
    content: string
    isStreaming?: boolean
    durationMs?: number
}

function formatDuration(ms: number): string {
    const seconds = Math.max(1, Math.floor(ms / 1000))
    if (seconds < 60) return `${seconds}s`
    const minutes = Math.floor(seconds / 60)
    const remaining = seconds % 60
    return `${minutes}m ${remaining}s`
}

/**
 * Netcatty-inspired collapsible thinking/reasoning block:
 * - Expanded while streaming with elapsed timer and auto-scroll
 * - Auto-collapses when streaming finishes, showing "Thought for Xs" + preview
 */
export function ThinkingBlock({
    content,
    isStreaming = false,
    durationMs,
}: ThinkingBlockProps) {
    const { t } = useTranslation()
    const [expanded, setExpanded] = useState(isStreaming)
    const [elapsed, setElapsed] = useState(0)
    const wasStreamingRef = useRef(isStreaming)
    const startRef = useRef(Date.now())
    const scrollRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (wasStreamingRef.current && !isStreaming) {
            setExpanded(false)
        } else if (!wasStreamingRef.current && isStreaming) {
            setExpanded(true)
            startRef.current = Date.now()
            setElapsed(0)
        }
        wasStreamingRef.current = isStreaming
    }, [isStreaming])

    useEffect(() => {
        if (!isStreaming) return
        const timer = window.setInterval(() => {
            setElapsed(Date.now() - startRef.current)
        }, 1000)
        return () => window.clearInterval(timer)
    }, [isStreaming])

    useEffect(() => {
        if (isStreaming && expanded && scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight
        }
    }, [content, isStreaming, expanded])

    const displayDuration = durationMs ?? elapsed
    const preview =
        content.length > 72 ? `${content.slice(0, 72).replace(/\s+/g, " ")}…` : content.replace(/\s+/g, " ")

    return (
        <div className="mb-2 rounded border bg-muted/40">
            <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
                className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-xs font-medium text-muted-foreground hover:bg-muted/60"
            >
                <ChevronRight
                    className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
                />
                {isStreaming && <LoaderCircle className="h-3 w-3 shrink-0 animate-spin" />}
                <span className="shrink-0">
                    {isStreaming
                        ? t("AIThinking")
                        : displayDuration > 0
                            ? t("AIThoughtFor", { duration: formatDuration(displayDuration) })
                            : t("AIReasoning")}
                </span>
                {isStreaming && elapsed > 0 && (
                    <span className="shrink-0 tabular-nums opacity-70">
                        {formatDuration(elapsed)}
                    </span>
                )}
                {!expanded && !isStreaming && preview && (
                    <span className="min-w-0 truncate font-normal opacity-60">{preview}</span>
                )}
            </button>
            {expanded && content && (
                <div
                    ref={scrollRef}
                    className="max-h-40 overflow-y-auto border-t px-2.5 py-2 whitespace-pre-wrap break-words text-xs text-muted-foreground"
                >
                    {content}
                </div>
            )}
        </div>
    )
}
