import {
    AIChatResponse,
    AIChatToolCall,
    AIConversation,
    AIExecResult,
    AIMessage,
    AIModelView,
    AIPermissionMode,
    AIProvider,
    AIToolApprovalView,
    AI_PROVIDER_OPTIONS,
    cancelAIConversationOperation,
    chatWithAIModel,
    createAIModel,
    decideAIToolApproval,
    deleteAIConversation,
    deleteAIModel,
    listAIConversationMessages,
    listAIConversations,
    listAIModels,
    listAIToolApprovals,
    streamChatWithAIModel,
    testAIModel,
    updateAIConversation,
    updateAIModel,
} from "@/api/ai"
import { getServers } from "@/api/server"
import { ThinkingBlock } from "@/components/ai/ThinkingBlock"
import {
    QUICK_OPS_COMMANDS,
    QuickOpsCommand,
    buildConversationMarkdown,
    filterQuickOpsCommands,
} from "@/components/ai/quickOps"
import { TerminalConnectionState, XtermComponent } from "@/components/terminal"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import useTerminal from "@/hooks/useTerminal"
import { ModelServer } from "@/types"
import {
    Activity,
    ArrowLeft,
    Bot,
    Clock3,
    Download,
    Expand,
    ExternalLink,
    Eye,
    LoaderCircle,
    MessageSquarePlus,
    Pencil,
    Plus,
    RefreshCw,
    Send,
    Server,
    ShieldCheck,
    SlidersHorizontal,
    Square,
    Trash2,
    Wifi,
    WifiOff,
    Zap,
} from "lucide-react"
import { ComponentType, SVGProps, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link, Navigate, useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com"

type ModelFormState = {
    id?: number
    name: string
    provider: AIProvider
    baseURL: string
    model: string
    apiKey: string
    enabled: boolean
}

type ChatLine = {
    id: string
    role: "user" | "assistant" | "tool"
    content: string
    reasoning?: string
    isStreaming?: boolean
    reasoningDurationMs?: number
    toolCall?: AIChatToolCall
    approvalDecision?: "approved" | "rejected"
    approvalPending?: "approving" | "rejecting"
}

type TerminalCommandRun = {
    id: string
    command: string
    serverID?: number
    status?: string
    result?: AIExecResult
    error?: string
}

const emptyForm: ModelFormState = {
    name: "",
    provider: "deepseek",
    baseURL: "",
    model: "deepseek-reasoner",
    apiKey: "",
    enabled: true,
}

export default function AIPage() {
    const { t } = useTranslation()
    const [searchParams, setSearchParams] = useSearchParams()
    const initialServerID = searchParams.get("server_id") || ""
    const { profile, loading: authLoading } = useAuth()
    const isAdmin = profile?.role === 0
    const {
        data: modelData,
        mutate: mutateModels,
        isLoading,
        error,
    } = useSWR<AIModelView[]>("/api/v1/ai/models", listAIModels)
    const [selectedModelID, setSelectedModelID] = useState("")
    const activeServerID = initialServerID
    const [dialogOpen, setDialogOpen] = useState(false)
    const [editing, setEditing] = useState<ModelFormState>(emptyForm)
    const [testingModel, setTestingModel] = useState(false)
    const [terminalRuns, setTerminalRuns] = useState<TerminalCommandRun[]>([])

    const appendAIToolRuns = useCallback((toolCalls: AIChatToolCall[] = []) => {
        const runs = toolCallsToTerminalRuns(toolCalls)
        if (runs.length === 0) return
        setTerminalRuns((current) => [...current, ...runs])
    }, [])

    useEffect(() => {
        if (!error) return
        toast(t("Error"), {
            description: t("Results.ErrorFetchingResource", {
                error: (error as Error)?.message ?? String(error),
            }),
        })
    }, [error, t])

    const models = modelData ?? []
    const enabledModels = models.filter((model) => model.enabled)
    const selectedModel = enabledModels.find((model) => String(model.id) === selectedModelID)

    useEffect(() => {
        if (selectedModelID && enabledModels.some((model) => String(model.id) === selectedModelID))
            return
        if (enabledModels.length > 0) {
            const nextModelID = String(enabledModels[0].id)
            queueMicrotask(() => setSelectedModelID(nextModelID))
        }
    }, [enabledModels, selectedModelID])

    if (authLoading) return null
    if (!isAdmin) return <Navigate to="/dashboard/settings/api-tokens" replace />

    const openCreate = () => {
        setEditing(emptyForm)
        setDialogOpen(true)
    }
    const openEdit = (model: AIModelView) => {
        setEditing({
            id: model.id,
            name: model.name,
            provider: model.provider,
            baseURL: model.base_url,
            model: model.model,
            apiKey: "",
            enabled: model.enabled,
        })
        setDialogOpen(true)
    }
    const handleDelete = async (model: AIModelView) => {
        if (!window.confirm(t("ConfirmDeleteAIModel", { name: model.name }))) return
        try {
            await deleteAIModel(model.id)
            toast(t("AIModelDeleted"))
            await mutateModels()
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        }
    }
    const handleTestModel = async (model: AIModelView) => {
        if (typeof testAIModel !== "function") return
        setTestingModel(true)
        try {
            const res = await testAIModel(model.id)
            toast(t("AIModelTestSuccess", { latency: res.latency_ms }))
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        } finally {
            setTestingModel(false)
        }
    }

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 flex-col gap-3 border-b pb-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Button variant="ghost" size="icon" asChild>
                        <Link to="/dashboard" aria-label={t("BackToDashboard")}>
                            <ArrowLeft className="h-4 w-4" />
                        </Link>
                    </Button>
                    <Bot className="h-5 w-5 shrink-0" />
                    <div className="min-w-0">
                        <h2 className="text-lg font-semibold">{t("AIOps")}</h2>
                        <div className="truncate text-xs text-muted-foreground">
                            {t("AIOpsWorkspaceHint")}
                        </div>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Select value={selectedModelID} onValueChange={setSelectedModelID}>
                        <SelectTrigger className="min-w-0 flex-1 sm:w-72 sm:flex-none">
                            <SelectValue
                                placeholder={isLoading ? t("Loading") : t("SelectAIModel")}
                            />
                        </SelectTrigger>
                        <SelectContent>
                            {enabledModels.map((model) => (
                                <SelectItem key={model.id} value={String(model.id)}>
                                    {model.name} ({model.model})
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    {selectedModel && (
                        <Button
                            variant="outline"
                            size="sm"
                            title={t("AIModelTest")}
                            aria-label={t("AIModelTest")}
                            disabled={testingModel}
                            onClick={() => handleTestModel(selectedModel)}
                        >
                            {testingModel ? (
                                <LoaderCircle className="h-4 w-4 animate-spin" />
                            ) : (
                                <Activity className="h-4 w-4" />
                            )}
                        </Button>
                    )}
                    {selectedModel && (
                        <Button variant="outline" size="sm" onClick={() => openEdit(selectedModel)}>
                            <Pencil className="h-4 w-4" />
                        </Button>
                    )}
                    {selectedModel && (
                        <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => handleDelete(selectedModel)}
                        >
                            <Trash2 className="h-4 w-4" />
                        </Button>
                    )}
                    <Button onClick={openCreate}>
                        <Plus className="mr-2 h-4 w-4" />
                        {t("CreateAIModel")}
                    </Button>
                </div>
            </div>

            <div className="grid min-h-[680px] flex-1 gap-4 py-4 xl:min-h-0 xl:grid-cols-[minmax(320px,1fr)_minmax(0,3fr)]">
                <ConversationWorkspace
                    model={selectedModel}
                    serverID={activeServerID}
                    onToolCalls={appendAIToolRuns}
                />
                <LiveTerminalPanel
                    serverID={activeServerID}
                    onSelectServerID={(nextID) => {
                        const next = new URLSearchParams(searchParams)
                        if (nextID) next.set("server_id", nextID)
                        else next.delete("server_id")
                        setSearchParams(next, { replace: true })
                    }}
                    aiRuns={terminalRuns}
                />
            </div>

            <AIModelDialog
                open={dialogOpen}
                onOpenChange={setDialogOpen}
                value={editing}
                onValueChange={setEditing}
                onSaved={async () => {
                    setDialogOpen(false)
                    await mutateModels()
                }}
            />
        </div>
    )
}

function ConversationWorkspace({
    model,
    serverID,
    onToolCalls,
}: {
    model?: AIModelView
    serverID: string
    onToolCalls: (toolCalls: AIChatToolCall[]) => void
}) {
    const { t } = useTranslation()
    const modelID = model?.id
    const {
        data: conversations,
        mutate: mutateConversations,
        isLoading,
    } = useSWR<AIConversation[]>(
        modelID ? `/api/v1/ai/conversations?model_id=${modelID}` : null,
        () => listAIConversations(modelID),
    )
    const [conversationID, setConversationID] = useState<number | undefined>()
    const [lines, setLines] = useState<ChatLine[]>([])
    const [message, setMessage] = useState("")
    const [maxToolRounds, setMaxToolRounds] = useState("4")
    const [permissionMode, setPermissionMode] = useState<AIPermissionMode>("confirm")
    const [submitting, setSubmitting] = useState(false)
    const [slashIndex, setSlashIndex] = useState(0)
    const chatScrollRef = useRef<HTMLDivElement>(null)
    const abortControllerRef = useRef<AbortController | null>(null)
    const activeConvIDRef = useRef<number | undefined>(undefined)

    const slashMatches = useMemo(() => filterQuickOpsCommands(message), [message])

    useEffect(() => {
        activeConvIDRef.current = conversationID
    }, [conversationID])

    useEffect(() => {
        setConversationID(undefined)
        setLines([])
    }, [modelID])

    useEffect(() => {
        if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight
        }
    }, [lines])

    const loadConversation = async (conversation: AIConversation) => {
        try {
            const [messages, pendingApprovals] = await Promise.all([
                listAIConversationMessages(conversation.id),
                typeof listAIToolApprovals === "function"
                    ? listAIToolApprovals(conversation.id, "pending").catch(() => [])
                    : Promise.resolve([] as AIToolApprovalView[]),
            ])
            setConversationID(conversation.id)
            const restoredLines = messagesToLines(messages)
            const approvalLines = pendingApprovals.map((approval) => {
                const call: AIChatToolCall = {
                    id: approval.tool_call_id,
                    approval_id: approval.id,
                    name: approval.tool_name,
                    arguments: approval.arguments,
                    status: "approval_required",
                    requires_approval: true,
                }
                return {
                    id: `pending-approval-${approval.id}`,
                    role: "tool" as const,
                    content: formatToolCall(call),
                    toolCall: call,
                }
            })
            setLines([...restoredLines, ...approvalLines])
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        }
    }

    const handleRenameConversation = async (conversation: AIConversation) => {
        if (typeof updateAIConversation !== "function") return
        const nextTitle = window.prompt(t("AIRenameConversation"), conversation.title || "")
        if (!nextTitle || !nextTitle.trim()) return
        try {
            await updateAIConversation(conversation.id, nextTitle.trim())
            await mutateConversations()
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        }
    }

    const handleDeleteConversation = async (conversation: AIConversation) => {
        if (typeof deleteAIConversation !== "function") return
        if (!window.confirm(t("AIConfirmDeleteConversation"))) return
        try {
            await deleteAIConversation(conversation.id)
            if (conversationID === conversation.id) {
                setConversationID(undefined)
                setLines([])
            }
            await mutateConversations()
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        }
    }

    const handleExportMarkdown = () => {
        if (lines.length === 0) return
        const activeConv = (conversations ?? []).find((c) => c.id === conversationID)
        const title = activeConv?.title || t("AIOpsChat")
        const markdown = buildConversationMarkdown(
            title,
            lines.map((line) => ({
                role: line.role,
                content: line.content,
                reasoning: line.reasoning,
                toolName: line.toolCall?.name,
            })),
        )
        const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" })
        const url = URL.createObjectURL(blob)
        const link = document.createElement("a")
        link.href = url
        link.download = `nezha-ai-ops-${conversationID ?? "chat"}.md`
        link.click()
        URL.revokeObjectURL(url)
    }

    const handleStop = async () => {
        abortControllerRef.current?.abort()
        const targetConvID = activeConvIDRef.current
        if (targetConvID && typeof cancelAIConversationOperation === "function") {
            try {
                await cancelAIConversationOperation(targetConvID)
            } catch {
                // ignore if turn already finished
            }
        }
    }

    const newConversation = () => {
        setConversationID(undefined)
        setLines([])
        setMessage("")
    }

    const appendChatResponse = (res: AIChatResponse) => {
        setConversationID(res.conversation_id)
        const stamp = Date.now()
        const toolLines = (res.tool_calls ?? []).map((call, idx) => ({
            id: `tool-${stamp}-${idx}`,
            role: "tool" as const,
            content: formatToolCall(call),
            toolCall: call,
        }))
        setLines((cur) => [
            ...cur,
            ...toolLines,
            {
                id: `assistant-${stamp}`,
                role: "assistant",
                content: res.answer,
                reasoning: res.reasoning_content,
            },
        ])
        onToolCalls(res.tool_calls ?? [])
    }

    const handleApprovalDecision = async (approvalID: number, approved: boolean) => {
        setSubmitting(true)
        setLines((cur) =>
            cur.map((line) =>
                line.toolCall?.approval_id === approvalID
                    ? { ...line, approvalPending: approved ? "approving" : "rejecting" }
                    : line,
            ),
        )
        try {
            const decision = await decideAIToolApproval(approvalID, { approved })
            setLines((cur) =>
                cur.map((line) =>
                    line.toolCall?.approval_id === approvalID
                        ? {
                            ...line,
                            approvalDecision: approved ? "approved" : "rejected",
                            approvalPending: undefined,
                        }
                        : line,
                ),
            )
            onToolCalls([
                {
                    name: decision.approval.tool_name,
                    arguments: decision.approval.arguments,
                    result: decision.approval.result,
                    error: decision.approval.error,
                    status: decision.approval.status,
                },
            ])
            if (decision.continuation) appendChatResponse(decision.continuation)
            if (decision.continuation_error) {
                toast(t("Error"), { description: decision.continuation_error })
            }
        } catch (e: any) {
            setLines((cur) =>
                cur.map((line) =>
                    line.toolCall?.approval_id === approvalID
                        ? { ...line, approvalPending: undefined }
                        : line,
                ),
            )
            toast(t("Error"), { description: e.message })
        } finally {
            setSubmitting(false)
        }
    }

    const submitPrompt = async (overridePrompt?: string) => {
        if (!modelID) {
            toast(t("Error"), { description: t("AIModelRequired") })
            return
        }
        const prompt = (overridePrompt ?? message).trim()
        if (!prompt) {
            toast(t("Error"), { description: t("AIMessageRequired") })
            return
        }
        const rounds = Number(maxToolRounds)
        if (!Number.isInteger(rounds) || rounds < 1 || rounds > 8) {
            toast(t("Error"), { description: t("AIMaxToolRoundsInvalid") })
            return
        }
        setSubmitting(true)
        const stamp = Date.now()
        const userLine: ChatLine = { id: `local-user-${stamp}`, role: "user", content: prompt }
        const streamLineID = `stream-assistant-${stamp}`
        const requestPayload = {
            model_id: modelID,
            conversation_id: conversationID,
            message: prompt,
            server_ids: serverID ? [Number(serverID)] : [],
            max_tool_rounds: rounds,
            permission_mode: permissionMode,
        }

        const useStream = typeof streamChatWithAIModel === "function"
        const controller = new AbortController()
        abortControllerRef.current = controller
        const reasoningStartRef = { current: 0 }

        setLines((cur) =>
            useStream
                ? [
                    ...cur,
                    userLine,
                    {
                        id: streamLineID,
                        role: "assistant",
                        content: "",
                        reasoning: "",
                        isStreaming: true,
                    },
                ]
                : [...cur, userLine],
        )

        try {
            let res: AIChatResponse
            if (useStream) {
                res = await streamChatWithAIModel(
                    requestPayload,
                    {
                        onConversationStarted: (payload) => {
                            activeConvIDRef.current = payload.conversation_id
                            setConversationID(payload.conversation_id)
                        },
                        onReasoningDelta: (delta) => {
                            if (!reasoningStartRef.current) reasoningStartRef.current = Date.now()
                            setLines((cur) =>
                                cur.map((line) =>
                                    line.id === streamLineID
                                        ? { ...line, reasoning: (line.reasoning ?? "") + delta }
                                        : line,
                                ),
                            )
                        },
                        onAssistantDelta: (delta) => {
                            setLines((cur) =>
                                cur.map((line) =>
                                    line.id === streamLineID
                                        ? { ...line, content: line.content + delta }
                                        : line,
                                ),
                            )
                        },
                        onToolStarted: (call) => {
                            const toolLineID = `live-tool-${call.id ?? Date.now()}`
                            const liveCall: AIChatToolCall = {
                                id: call.id,
                                name: call.name,
                                arguments: call.arguments,
                                status: "running",
                            }
                            setLines((cur) => {
                                const idx = cur.findIndex((l) => l.id === streamLineID)
                                const toolLine: ChatLine = {
                                    id: toolLineID,
                                    role: "tool",
                                    content: formatToolCall(liveCall),
                                    toolCall: liveCall,
                                }
                                if (idx === -1) return [...cur, toolLine]
                                return [...cur.slice(0, idx), toolLine, ...cur.slice(idx)]
                            })
                        },
                        onToolCompleted: (call) => {
                            setLines((cur) =>
                                cur.map((line) =>
                                    line.role === "tool" && line.toolCall?.id && line.toolCall.id === call.id
                                        ? { ...line, content: formatToolCall(call), toolCall: call }
                                        : line,
                                ),
                            )
                        },
                    },
                    controller.signal,
                )
                const reasoningDurationMs = reasoningStartRef.current
                    ? Date.now() - reasoningStartRef.current
                    : undefined
                setConversationID(res.conversation_id)
                setLines((cur) => {
                    const withoutLiveTools = cur.filter(
                        (line) => !line.id.startsWith("live-tool-") && line.id !== streamLineID,
                    )
                    const toolLines = (res.tool_calls ?? []).map((call, idx) => ({
                        id: `tool-${stamp}-${idx}`,
                        role: "tool" as const,
                        content: formatToolCall(call),
                        toolCall: call,
                    }))
                    return [
                        ...withoutLiveTools,
                        ...toolLines,
                        {
                            id: `assistant-${stamp}`,
                            role: "assistant",
                            content: res.answer,
                            reasoning: res.reasoning_content,
                            reasoningDurationMs,
                            isStreaming: false,
                        },
                    ]
                })
                onToolCalls(res.tool_calls ?? [])
            } else {
                res = await chatWithAIModel(requestPayload)
                appendChatResponse(res)
            }
            setMessage("")
            await mutateConversations()
        } catch (e: any) {
            const aborted = e?.name === "AbortError" || controller.signal.aborted
            setLines((cur) => {
                const cleaned = cur.map((line) =>
                    line.id === streamLineID ? { ...line, isStreaming: false } : line,
                )
                if (aborted) {
                    return cleaned.map((line) =>
                        line.id === streamLineID && !line.content
                            ? { ...line, content: t("AIOperationCancelled") }
                            : line,
                    )
                }
                const withoutEmptyStream = cleaned.filter(
                    (line) => !(line.id === streamLineID && !line.content && !line.reasoning),
                )
                return [
                    ...withoutEmptyStream,
                    { id: `error-${Date.now()}`, role: "assistant", content: e.message },
                ]
            })
            if (!aborted) {
                toast(t("Error"), { description: e.message })
            }
        } finally {
            abortControllerRef.current = null
            setSubmitting(false)
        }
    }

    const submit = () => submitPrompt()

    const applyQuickOps = (cmd: QuickOpsCommand) => {
        setMessage(cmd.prompt)
        setSlashIndex(0)
    }

    return (
        <section className="flex h-[calc(100dvh-10rem)] min-h-[560px] min-w-0 flex-col overflow-hidden rounded-md border bg-background xl:h-auto xl:min-h-0">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                <div className="min-w-28 flex-1">
                    <div className="flex items-center gap-2">
                        <Bot className="h-4 w-4" />
                        <h3 className="whitespace-nowrap font-semibold">{t("AIOpsChat")}</h3>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                        {model ? `${model.name} / ${model.model}` : t("SelectAIModel")}
                    </div>
                </div>
                <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">
                    <HistoryPopover
                        conversations={conversations ?? []}
                        conversationID={conversationID}
                        isLoading={isLoading}
                        onSelect={loadConversation}
                        onRename={handleRenameConversation}
                        onDelete={handleDeleteConversation}
                    />
                    <PermissionModeMenu value={permissionMode} onValueChange={setPermissionMode} />
                    {lines.length > 0 && (
                        <Button
                            variant="outline"
                            size="sm"
                            title={t("AIExportMarkdown")}
                            aria-label={t("AIExportMarkdown")}
                            onClick={handleExportMarkdown}
                        >
                            <Download className="h-4 w-4" />
                        </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={newConversation}>
                        <MessageSquarePlus className="mr-2 h-4 w-4" />
                        {t("AINewChat")}
                    </Button>
                </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    <div ref={chatScrollRef} className="min-h-0 flex-1 overflow-y-auto p-4">
                        {lines.length === 0 ? (
                            <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                                <div className="text-sm text-muted-foreground">
                                    {t("AIEmptyChat")}
                                </div>
                                <div className="flex max-w-md flex-wrap justify-center gap-1.5">
                                    {QUICK_OPS_COMMANDS.map((cmd) => (
                                        <Button
                                            key={cmd.slug}
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            className="h-7 text-xs font-normal"
                                            disabled={!modelID || submitting}
                                            onClick={() => applyQuickOps(cmd)}
                                        >
                                            /{cmd.slug} · {t(cmd.labelKey)}
                                        </Button>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="min-w-0 space-y-3">
                                {lines.map((line) => (
                                    <ChatBubble
                                        key={line.id}
                                        line={line}
                                        onApprovalDecision={handleApprovalDecision}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="relative shrink-0 border-t bg-background p-3">
                        {slashMatches.length > 0 && (
                            <div
                                role="listbox"
                                aria-label={t("AIQuickCommands")}
                                className="absolute inset-x-3 bottom-full mb-1 max-h-56 overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
                            >
                                {slashMatches.map((cmd, idx) => (
                                    <button
                                        key={cmd.slug}
                                        type="button"
                                        role="option"
                                        aria-selected={idx === slashIndex}
                                        className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs ${
                                            idx === slashIndex ? "bg-secondary" : "hover:bg-muted"
                                        }`}
                                        onMouseDown={(e) => {
                                            e.preventDefault()
                                            applyQuickOps(cmd)
                                        }}
                                    >
                                        <span className="font-mono font-medium">/{cmd.slug}</span>
                                        <span className="truncate text-muted-foreground">
                                            {t(cmd.descKey)}
                                        </span>
                                    </button>
                                ))}
                            </div>
                        )}
                        <details className="group mb-3 rounded-md border bg-muted/20">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
                                <span className="flex min-w-0 items-center gap-2 font-medium">
                                    <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{t("AIOpsScopeAndLimits")}</span>
                                </span>
                                <span className="max-w-[48%] shrink-0 text-right text-xs leading-4 text-muted-foreground">
                                    {t("AIOpsCurrentServer")}
                                    {` · ${t("AIOpsSteps", { count: maxToolRounds })}`}
                                </span>
                            </summary>
                            <div className="border-t p-3">
                                <div className="space-y-2">
                                    <div>
                                        <Label>{t("AIOpsMaxSteps")}</Label>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {t("AIOpsMaxStepsHint")}
                                        </p>
                                    </div>
                                    <Select value={maxToolRounds} onValueChange={setMaxToolRounds}>
                                        <SelectTrigger>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {[1, 2, 4, 6, 8].map((value) => (
                                                <SelectItem key={value} value={String(value)}>
                                                    {t("AIOpsSteps", { count: value })}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        </details>
                        <div className="flex min-w-0 items-end gap-2">
                            <Textarea
                                className="min-h-20 min-w-0 flex-1 resize-y"
                                placeholder={t("AIMessage")}
                                value={message}
                                onChange={(e) => {
                                    setMessage(e.target.value)
                                    setSlashIndex(0)
                                }}
                                onKeyDown={(e) => {
                                    if (e.nativeEvent.isComposing) return
                                    if (slashMatches.length > 0) {
                                        if (e.key === "ArrowDown") {
                                            e.preventDefault()
                                            setSlashIndex((i) => (i + 1) % slashMatches.length)
                                            return
                                        }
                                        if (e.key === "ArrowUp") {
                                            e.preventDefault()
                                            setSlashIndex(
                                                (i) => (i - 1 + slashMatches.length) % slashMatches.length,
                                            )
                                            return
                                        }
                                        if (e.key === "Enter" && !e.shiftKey) {
                                            e.preventDefault()
                                            applyQuickOps(slashMatches[slashIndex] ?? slashMatches[0])
                                            return
                                        }
                                        if (e.key === "Escape") {
                                            e.preventDefault()
                                            setMessage("")
                                            return
                                        }
                                    }
                                    if (e.key === "Enter" && !e.shiftKey) {
                                        e.preventDefault()
                                        if (!submitting && modelID) {
                                            submit()
                                        }
                                    }
                                }}
                            />
                            {submitting ? (
                                <Button
                                    variant="destructive"
                                    className="shrink-0"
                                    aria-label={t("AIStopGeneration")}
                                    title={t("AIStopGeneration")}
                                    onClick={handleStop}
                                >
                                    <Square className="h-4 w-4" />
                                </Button>
                            ) : (
                                <Button
                                    className="shrink-0"
                                    aria-label={t("Send")}
                                    onClick={submit}
                                    disabled={submitting || !modelID}
                                >
                                    <Send className="h-4 w-4" />
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </section>
    )
}

function HistoryPopover({
    conversations,
    conversationID,
    isLoading,
    onSelect,
    onRename,
    onDelete,
}: {
    conversations: AIConversation[]
    conversationID?: number
    isLoading: boolean
    onSelect: (conversation: AIConversation) => Promise<void>
    onRename: (conversation: AIConversation) => Promise<void>
    onDelete: (conversation: AIConversation) => Promise<void>
}) {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)

    const selectConversation = async (conversation: AIConversation) => {
        await onSelect(conversation)
        setOpen(false)
    }

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                    <Clock3 className="mr-2 h-4 w-4" />
                    {t("AIHistory")}
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
                <div className="border-b px-3 py-2 text-sm font-medium">{t("AIHistoryTitle")}</div>
                <div className="max-h-80 overflow-y-auto p-2">
                    {isLoading ? (
                        <div className="p-2 text-xs text-muted-foreground">{t("Loading")}...</div>
                    ) : conversations.length === 0 ? (
                        <div className="p-2 text-xs text-muted-foreground">{t("NoResults")}</div>
                    ) : (
                        conversations.map((conversation) => (
                            <div
                                key={conversation.id}
                                className={`group mb-1 flex items-center gap-1 rounded-md px-2 py-1.5 text-xs hover:bg-secondary ${
                                    conversationID === conversation.id
                                        ? "bg-secondary text-primary"
                                        : ""
                                }`}
                            >
                                <button
                                    type="button"
                                    className="min-w-0 flex-1 text-left"
                                    onClick={() => selectConversation(conversation)}
                                >
                                    <div className="truncate font-medium">
                                        {conversation.title || t("Untitled")}
                                    </div>
                                    <div className="mt-0.5 truncate text-muted-foreground">
                                        {new Date(conversation.updated_at).toLocaleString()}
                                    </div>
                                </button>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 shrink-0 opacity-0 group-hover:opacity-100"
                                    aria-label={t("AIRenameConversation")}
                                    onClick={() => onRename(conversation)}
                                >
                                    <Pencil className="h-3 w-3" />
                                </Button>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 shrink-0 text-destructive opacity-0 group-hover:opacity-100"
                                    aria-label={t("Delete")}
                                    onClick={() => onDelete(conversation)}
                                >
                                    <Trash2 className="h-3 w-3" />
                                </Button>
                            </div>
                        ))
                    )}
                </div>
            </PopoverContent>
        </Popover>
    )
}

type PermissionOption = {
    value: AIPermissionMode
    label: string
    hint: string
    icon: ComponentType<SVGProps<SVGSVGElement>>
}

function PermissionModeMenu({
    value,
    onValueChange,
}: {
    value: AIPermissionMode
    onValueChange: (value: AIPermissionMode) => void
}) {
    const { t } = useTranslation()
    const options: PermissionOption[] = [
        {
            value: "auto",
            label: t("AIPermissionAuto"),
            hint: t("AIPermissionAutoHint"),
            icon: Zap,
        },
        {
            value: "confirm",
            label: t("AIPermissionConfirm"),
            hint: t("AIPermissionConfirmHint"),
            icon: ShieldCheck,
        },
        {
            value: "observer",
            label: t("AIPermissionObserver"),
            hint: t("AIPermissionObserverHint"),
            icon: Eye,
        },
    ]
    const selected = options.find((option) => option.value === value) ?? options[1]
    const SelectedIcon = selected.icon

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" aria-label={t("AIOpsPermissionMode")}>
                    <SelectedIcon className="mr-2 h-4 w-4" />
                    {selected.label}
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuRadioGroup
                    value={value}
                    onValueChange={(next) => onValueChange(next as AIPermissionMode)}
                >
                    {options.map((option) => {
                        const Icon = option.icon
                        return (
                            <DropdownMenuRadioItem key={option.value} value={option.value}>
                                <div className="flex min-w-0 items-start gap-2">
                                    <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                                    <div className="min-w-0">
                                        <div className="text-sm font-medium">{option.label}</div>
                                        <div className="text-xs text-muted-foreground">
                                            {option.hint}
                                        </div>
                                    </div>
                                </div>
                            </DropdownMenuRadioItem>
                        )
                    })}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

function ChatBubble({
    line,
    onApprovalDecision,
}: {
    line: ChatLine
    onApprovalDecision?: (approvalID: number, approved: boolean) => void
}) {
    const { t } = useTranslation()
    const isUser = line.role === "user"
    const isTool = line.role === "tool"
    const approvalID = line.toolCall?.approval_id
    const needsApproval =
        !!line.toolCall?.requires_approval && !!approvalID && !line.approvalDecision
    let bubbleTone = "bg-background"
    if (isTool) bubbleTone = "bg-muted font-mono text-xs"
    if (isUser) bubbleTone = "bg-primary text-primary-foreground"
    return (
        <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
            <div
                className={`min-w-0 max-w-[88%] overflow-hidden rounded-md border px-3 py-2 text-sm [overflow-wrap:anywhere] ${bubbleTone}`}
            >
                {!isTool && (
                    <div className="mb-1 text-[11px] font-medium opacity-70">
                        {isUser ? t("You") : t("AIAnswer")}
                    </div>
                )}
                {(line.reasoning || (line.isStreaming && !line.content)) && (
                    <ThinkingBlock
                        content={line.reasoning ?? ""}
                        isStreaming={!!line.isStreaming && !line.content}
                        durationMs={line.reasoningDurationMs}
                    />
                )}
                {isTool && line.toolCall ? (
                    <details>
                        <summary className="flex cursor-pointer items-center gap-1.5 break-all font-medium">
                            {line.toolCall.status === "running" && (
                                <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            )}
                            <span>{toolCallTitle(line.toolCall)}</span>
                        </summary>
                        <div className="mt-2 whitespace-pre-wrap break-words border-t pt-2 font-mono text-xs text-muted-foreground">
                            {line.content}
                        </div>
                    </details>
                ) : (
                    <div className="whitespace-pre-wrap break-words">
                        {line.content}
                        {line.isStreaming && line.content && (
                            <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-current align-middle" />
                        )}
                    </div>
                )}
                {line.approvalDecision && (
                    <div className="mt-3 border-t pt-2">
                        <Badge variant="outline">
                            {t(
                                line.approvalDecision === "approved"
                                    ? "AIApprovalApproved"
                                    : "AIApprovalRejected",
                            )}
                        </Badge>
                    </div>
                )}
                {needsApproval && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t pt-2">
                        <Badge variant="outline">{t("AIApprovalRequired")}</Badge>
                        <Button
                            size="sm"
                            disabled={!!line.approvalPending}
                            onClick={() => onApprovalDecision?.(approvalID, true)}
                        >
                            {line.approvalPending === "approving" && (
                                <LoaderCircle className="h-4 w-4 animate-spin" />
                            )}
                            {t(
                                line.approvalPending === "approving"
                                    ? "AIApprovalExecuting"
                                    : "AIApproveCommand",
                            )}
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={!!line.approvalPending}
                            onClick={() => onApprovalDecision?.(approvalID, false)}
                        >
                            {line.approvalPending === "rejecting" && (
                                <LoaderCircle className="h-4 w-4 animate-spin" />
                            )}
                            {t(
                                line.approvalPending === "rejecting"
                                    ? "AIApprovalProcessing"
                                    : "AIDenyCommand",
                            )}
                        </Button>
                    </div>
                )}
            </div>
        </div>
    )
}

function LiveTerminalPanel({
    serverID,
    onSelectServerID,
    aiRuns,
}: {
    serverID: string
    onSelectServerID?: (serverID: string) => void
    aiRuns: TerminalCommandRun[]
}) {
    const { t } = useTranslation()
    const { data: servers } = useSWR<ModelServer[]>("/api/v1/server", getServers)
    const [connectionAttempt, setConnectionAttempt] = useState(0)
    const [connectionState, setConnectionState] = useState<TerminalConnectionState>("disconnected")
    const [sessionClosed, setSessionClosed] = useState(false)
    const terminalContainerRef = useRef<HTMLDivElement>(null)
    const serverOptions = useMemo(() => servers ?? [], [servers])
    const terminal = useTerminal(serverID ? Number(serverID) : undefined, connectionAttempt)
    const selectedServer = serverOptions.find((server) => String(server.id) === serverID)

    useEffect(() => {
        const nextState = serverID ? "connecting" : "disconnected"
        queueMicrotask(() => {
            setSessionClosed(false)
            setConnectionState(nextState)
        })
    }, [connectionAttempt, serverID])

    const reconnect = () => {
        setSessionClosed(false)
        setConnectionState("connecting")
        setConnectionAttempt((attempt) => attempt + 1)
    }

    return (
        <section className="flex min-h-[680px] min-w-0 flex-col overflow-hidden rounded-md border bg-background xl:min-h-0">
            <div className="flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <Server className="h-4 w-4" />
                        <h3 className="font-semibold">{t("AISSHTerminal")}</h3>
                        <TerminalStatus state={connectionState} />
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                        {selectedServer
                            ? `#${selectedServer.id} ${selectedServer.name}`
                            : t("AISSHTerminalHint")}
                    </div>
                </div>
                <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
                    {!serverID && serverOptions.length > 0 && onSelectServerID && (
                        <Select value={serverID} onValueChange={onSelectServerID}>
                            <SelectTrigger className="h-8 w-48">
                                <SelectValue placeholder={t("Results.SelectServer")} />
                            </SelectTrigger>
                            <SelectContent>
                                {serverOptions.map((server) => (
                                    <SelectItem key={server.id} value={String(server.id)}>
                                        #{server.id} {server.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}
                    <Button
                        variant="outline"
                        size="icon"
                        title={t("AITerminalReconnect")}
                        aria-label={t("AITerminalReconnect")}
                        onClick={reconnect}
                        disabled={!serverID}
                    >
                        <RefreshCw className="h-4 w-4" />
                    </Button>
                    <Button
                        variant="outline"
                        size="icon"
                        title={t("AITerminalFullscreen")}
                        aria-label={t("AITerminalFullscreen")}
                        onClick={() => terminalContainerRef.current?.requestFullscreen()}
                    >
                        <Expand className="h-4 w-4" />
                    </Button>
                    <Button
                        variant="outline"
                        size="icon"
                        title={t("AITerminalOpenStandalone")}
                        aria-label={t("AITerminalOpenStandalone")}
                        onClick={() => window.open(`/dashboard/terminal/${serverID}`, "_blank")}
                        disabled={!serverID}
                    >
                        <ExternalLink className="h-4 w-4" />
                    </Button>
                </div>
            </div>
            <div ref={terminalContainerRef} className="relative min-h-0 flex-1 bg-black">
                {terminal?.session_id ? (
                    <XtermComponent
                        key={`${terminal.session_id}-${connectionAttempt}`}
                        className="h-full w-full overflow-hidden bg-black p-4"
                        wsUrl={`/api/v1/ws/terminal/${terminal.session_id}`}
                        setClose={setSessionClosed}
                        onConnectionState={setConnectionState}
                        externalWrites={aiRuns.map(terminalRunToExternalWrite)}
                    />
                ) : (
                    <div className="flex h-full items-center justify-center gap-2 text-sm text-neutral-400">
                        {serverID ? (
                            <>
                                <LoaderCircle className="h-4 w-4 animate-spin" />
                                {t("AITerminalConnecting")}
                            </>
                        ) : (
                            t("Results.SelectServer")
                        )}
                    </div>
                )}
                {sessionClosed && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/90 text-neutral-300">
                        <WifiOff className="h-6 w-6" />
                        <span className="text-sm">{t("AITerminalDisconnected")}</span>
                        <Button variant="secondary" size="sm" onClick={reconnect}>
                            <RefreshCw className="mr-2 h-4 w-4" />
                            {t("AITerminalReconnect")}
                        </Button>
                    </div>
                )}
            </div>
        </section>
    )
}

function TerminalStatus({ state }: { state: TerminalConnectionState }) {
    const { t } = useTranslation()
    const connected = state === "connected"
    const connecting = state === "connecting"
    let labelKey = "AITerminalDisconnected"
    if (connected) labelKey = "AITerminalConnected"
    if (connecting) labelKey = "AITerminalConnecting"
    return (
        <Badge variant="outline" className="gap-1.5 font-normal">
            {connecting ? (
                <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : connected ? (
                <Wifi className="h-3 w-3 text-emerald-500" />
            ) : (
                <WifiOff className="h-3 w-3 text-red-500" />
            )}
            {t(labelKey)}
        </Badge>
    )
}

function toolCallsToTerminalRuns(toolCalls: AIChatToolCall[]): TerminalCommandRun[] {
    const stamp = Date.now()
    return toolCalls
        .map((call, index): TerminalCommandRun | null => {
            if (!isExecToolName(call.name)) return null
            const args = normalizeToolArgs(call.arguments)
            const cmd = stringField(args, "cmd")
            if (!cmd) return null
            const argv = arrayField(args, "args")
            return {
                id: `ai-${stamp}-${index}-${call.id ?? call.approval_id ?? "tool"}`,
                command: formatCommand(cmd, argv),
                serverID: numberField(args, "server_id"),
                status: call.status,
                result: normalizeExecResult(call.result),
                error: call.error,
            }
        })
        .filter((run): run is TerminalCommandRun => run !== null)
}

function isExecToolName(name: string): boolean {
    return name === "server_exec" || name === "server.exec"
}

function normalizeToolArgs(raw: unknown): Record<string, unknown> {
    if (!raw) return {}
    if (typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw)
            return isRecord(parsed) ? parsed : {}
        } catch {
            return {}
        }
    }
    return isRecord(raw) ? raw : {}
}

function normalizeExecResult(raw: unknown): AIExecResult | undefined {
    if (!isRecord(raw)) return undefined
    if (typeof raw.exit_code !== "number") return undefined
    return {
        exit_code: raw.exit_code,
        stdout: typeof raw.stdout === "string" ? raw.stdout : "",
        stderr: typeof raw.stderr === "string" ? raw.stderr : "",
        duration_ms: typeof raw.duration_ms === "number" ? raw.duration_ms : 0,
        stdout_truncated: raw.stdout_truncated === true,
        stderr_truncated: raw.stderr_truncated === true,
        timed_out: raw.timed_out === true,
        error: typeof raw.error === "string" ? raw.error : undefined,
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stringField(value: Record<string, unknown>, key: string): string {
    const field = value[key]
    return typeof field === "string" ? field : ""
}

function numberField(value: Record<string, unknown>, key: string): number | undefined {
    const field = value[key]
    return typeof field === "number" && Number.isFinite(field) ? field : undefined
}

function arrayField(value: Record<string, unknown>, key: string): string[] {
    const field = value[key]
    return Array.isArray(field) ? field.map(String) : []
}

function formatCommand(cmd: string, args: string[] = []): string {
    return [cmd, ...args].filter(Boolean).join(" ")
}

function terminalRunToExternalWrite(run: TerminalCommandRun): { id: string; text: string } {
    const lines = ["", `$ ${run.command}${run.serverID ? `  #${run.serverID}` : ""}`]
    if (run.result?.stdout) lines.push(run.result.stdout.trimEnd())
    if (run.result?.stderr) lines.push(run.result.stderr.trimEnd())
    if (run.result?.error) lines.push(run.result.error)
    if (run.error) lines.push(run.error)
    if (run.result) {
        lines.push(`[exit ${run.result.exit_code}, ${run.result.duration_ms}ms]`)
    } else if (run.status) {
        lines.push(`[${run.status}]`)
    }
    return { id: run.id, text: `${lines.join("\r\n")}\r\n` }
}

function formatToolCall(call: AIChatToolCall): string {
    return JSON.stringify(call, null, 2)
}

function toolCallTitle(call: AIChatToolCall): string {
    const args = normalizeToolArgs(call.arguments)
    const command = formatCommand(stringField(args, "cmd"), arrayField(args, "args"))
    if (command) return command
    const path = stringField(args, "path")
    if (path) return `${call.name}: ${path}`
    return call.name
}

function messagesToLines(messages: AIMessage[]): ChatLine[] {
    return messages
        .filter((msg) => msg.content || msg.reasoning_content || msg.tool_result_json)
        .map((msg) => ({
            id: String(msg.id),
            role: msg.role,
            content: msg.content || msg.tool_result_json || "",
            reasoning: msg.reasoning_content,
        }))
}

function AIModelDialog({
    open,
    onOpenChange,
    value,
    onValueChange,
    onSaved,
}: {
    open: boolean
    onOpenChange: (v: boolean) => void
    value: ModelFormState
    onValueChange: (v: ModelFormState) => void
    onSaved: () => Promise<void>
}) {
    const { t } = useTranslation()
    const [submitting, setSubmitting] = useState(false)
    const isEdit = !!value.id

    const setField = <K extends keyof ModelFormState>(key: K, fieldValue: ModelFormState[K]) => {
        const next = { ...value, [key]: fieldValue }
        if (key === "provider" && fieldValue === "deepseek" && !value.model.trim()) {
            next.model = "deepseek-chat"
        }
        onValueChange(next)
    }

    const submit = async () => {
        const name = value.name.trim()
        const model = value.model.trim()
        const apiKey = value.apiKey.trim()
        const baseURL = value.baseURL.trim()
        if (!name) {
            toast(t("Error"), { description: t("NameRequired") })
            return
        }
        if (!model) {
            toast(t("Error"), { description: t("AIModelRequired") })
            return
        }
        if (!isEdit && !apiKey) {
            toast(t("Error"), { description: t("AIAPIKeyRequired") })
            return
        }
        if (value.provider === "custom" && !baseURL) {
            toast(t("Error"), { description: t("AIBaseURLRequired") })
            return
        }
        setSubmitting(true)
        try {
            const payload = {
                name,
                provider: value.provider,
                base_url: baseURL || undefined,
                model,
                enabled: value.enabled,
            }
            if (isEdit && value.id) {
                await updateAIModel(value.id, apiKey ? { ...payload, api_key: apiKey } : payload)
                toast(t("AIModelUpdated"))
            } else {
                await createAIModel({ ...payload, api_key: apiKey })
                toast(t("AIModelCreated"))
            }
            await onSaved()
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>{isEdit ? t("EditAIModel") : t("CreateAIModel")}</DialogTitle>
                    <DialogDescription>{t("AIModelDialogDescription")}</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-2">
                    <div className="grid gap-2">
                        <Label htmlFor="ai-name">{t("Name")}</Label>
                        <Input
                            id="ai-name"
                            value={value.name}
                            onChange={(e) => setField("name", e.target.value)}
                        />
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="grid gap-2">
                            <Label>{t("Provider")}</Label>
                            <Select
                                value={value.provider}
                                onValueChange={(v) => setField("provider", v as AIProvider)}
                            >
                                <SelectTrigger>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {AI_PROVIDER_OPTIONS.map((provider) => (
                                        <SelectItem key={provider.value} value={provider.value}>
                                            {provider.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="grid gap-2">
                            <Label htmlFor="ai-model">{t("AIModel")}</Label>
                            <Input
                                id="ai-model"
                                placeholder="deepseek-chat"
                                value={value.model}
                                onChange={(e) => setField("model", e.target.value)}
                            />
                        </div>
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="ai-base-url">{t("AIBaseURL")}</Label>
                        <Input
                            id="ai-base-url"
                            placeholder={
                                value.provider === "deepseek"
                                    ? DEFAULT_DEEPSEEK_BASE_URL
                                    : "https://api.example.com/v1"
                            }
                            value={value.baseURL}
                            onChange={(e) => setField("baseURL", e.target.value)}
                        />
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="ai-api-key">{t("AIAPIKey")}</Label>
                        <Input
                            id="ai-api-key"
                            type="password"
                            placeholder={isEdit ? t("AIAPIKeyEditPlaceholder") : ""}
                            value={value.apiKey}
                            onChange={(e) => setField("apiKey", e.target.value)}
                        />
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                            checked={value.enabled}
                            onCheckedChange={(checked) => setField("enabled", checked === true)}
                        />
                        {t("Enable")}
                    </label>
                </div>
                <DialogFooter>
                    <DialogClose asChild>
                        <Button variant="outline">{t("Cancel")}</Button>
                    </DialogClose>
                    <Button onClick={submit} disabled={submitting}>
                        {submitting ? t("Loading") + "..." : t("Confirm")}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
