import {
    AIConversation,
    AIMessage,
    AIModelView,
    AIProvider,
    AI_PROVIDER_OPTIONS,
    chatWithAIModel,
    createAIModel,
    deleteAIModel,
    listAIConversationMessages,
    listAIConversations,
    listAIModels,
    updateAIModel,
} from "@/api/ai"
import { getServers } from "@/api/server"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
    ArrowLeft,
    Bot,
    Clock3,
    Expand,
    ExternalLink,
    LoaderCircle,
    MessageSquarePlus,
    Pencil,
    Plus,
    RefreshCw,
    Send,
    Server,
    SlidersHorizontal,
    Trash2,
    Wifi,
    WifiOff,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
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
    const [searchParams] = useSearchParams()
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
    const [dialogOpen, setDialogOpen] = useState(false)
    const [editing, setEditing] = useState<ModelFormState>(emptyForm)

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
            setSelectedModelID(String(enabledModels[0].id))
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
                <ConversationWorkspace model={selectedModel} />
                <LiveTerminalPanel initialServerID={initialServerID} />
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

function ConversationWorkspace({ model }: { model?: AIModelView }) {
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
    const { data: servers } = useSWR<ModelServer[]>("/api/v1/server", getServers)
    const [selectedServerIDs, setSelectedServerIDs] = useState<number[]>([])
    const [maxToolRounds, setMaxToolRounds] = useState("4")
    const [submitting, setSubmitting] = useState(false)

    useEffect(() => {
        setConversationID(undefined)
        setLines([])
    }, [modelID])

    const loadConversation = async (conversation: AIConversation) => {
        try {
            const messages = await listAIConversationMessages(conversation.id)
            setConversationID(conversation.id)
            setLines(messagesToLines(messages))
        } catch (e: any) {
            toast(t("Error"), { description: e.message })
        }
    }

    const newConversation = () => {
        setConversationID(undefined)
        setLines([])
        setMessage("")
    }

    const submit = async () => {
        if (!modelID) {
            toast(t("Error"), { description: t("AIModelRequired") })
            return
        }
        const prompt = message.trim()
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
        const userLine = { id: `local-user-${Date.now()}`, role: "user" as const, content: prompt }
        setLines((cur) => [...cur, userLine])
        try {
            const res = await chatWithAIModel({
                model_id: modelID,
                conversation_id: conversationID,
                message: prompt,
                server_ids: selectedServerIDs,
                max_tool_rounds: rounds,
            })
            setConversationID(res.conversation_id)
            setLines((cur) => [
                ...cur,
                ...(res.tool_calls ?? []).map((call, idx) => ({
                    id: `tool-${Date.now()}-${idx}`,
                    role: "tool" as const,
                    content: JSON.stringify(call, null, 2),
                })),
                {
                    id: `assistant-${Date.now()}`,
                    role: "assistant",
                    content: res.answer,
                    reasoning: res.reasoning_content,
                },
            ])
            setMessage("")
            await mutateConversations()
        } catch (e: any) {
            setLines((cur) => [
                ...cur,
                { id: `error-${Date.now()}`, role: "assistant", content: e.message },
            ])
            toast(t("Error"), { description: e.message })
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <section className="flex h-[calc(100dvh-10rem)] min-h-[560px] min-w-0 flex-col overflow-hidden rounded-md border bg-background xl:h-auto xl:min-h-0">
            <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <Bot className="h-4 w-4" />
                        <h3 className="font-semibold">{t("AIOpsChat")}</h3>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                        {model ? `${model.name} / ${model.model}` : t("SelectAIModel")}
                    </div>
                </div>
                <Button variant="outline" size="sm" onClick={newConversation}>
                    <MessageSquarePlus className="mr-2 h-4 w-4" />
                    {t("AINewChat")}
                </Button>
            </div>
            <div className="grid min-h-0 flex-1 grid-rows-[170px_minmax(0,1fr)] overflow-hidden">
                <aside className="min-h-0 border-b">
                    <div className="flex h-10 items-center gap-2 border-b px-3 text-xs font-medium text-muted-foreground">
                        <Clock3 className="h-4 w-4" />
                        {t("AIHistory")}
                    </div>
                    <div className="h-[calc(100%-2.5rem)] overflow-y-auto p-2">
                        {isLoading ? (
                            <div className="p-2 text-xs text-muted-foreground">
                                {t("Loading")}...
                            </div>
                        ) : !conversations?.length ? (
                            <div className="p-2 text-xs text-muted-foreground">
                                {t("NoResults")}
                            </div>
                        ) : (
                            conversations.map((conversation) => (
                                <button
                                    key={conversation.id}
                                    className={`mb-1 w-full rounded-md px-2 py-2 text-left text-xs hover:bg-secondary ${
                                        conversationID === conversation.id
                                            ? "bg-secondary text-primary"
                                            : ""
                                    }`}
                                    onClick={() => loadConversation(conversation)}
                                >
                                    <div className="truncate font-medium">
                                        {conversation.title || t("Untitled")}
                                    </div>
                                    <div className="mt-1 truncate text-muted-foreground">
                                        {new Date(conversation.updated_at).toLocaleString()}
                                    </div>
                                </button>
                            ))
                        )}
                    </div>
                </aside>
                <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                        {lines.length === 0 ? (
                            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                                {t("AIEmptyChat")}
                            </div>
                        ) : (
                            <div className="min-w-0 space-y-3">
                                {lines.map((line) => (
                                    <ChatBubble key={line.id} line={line} />
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="shrink-0 border-t bg-background p-3">
                        <details className="group mb-3 rounded-md border bg-muted/20">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
                                <span className="flex min-w-0 items-center gap-2 font-medium">
                                    <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" />
                                    <span className="truncate">{t("AIOpsScopeAndLimits")}</span>
                                </span>
                                <span className="max-w-[48%] shrink-0 text-right text-xs leading-4 text-muted-foreground">
                                    {selectedServerIDs.length > 0
                                        ? t("AIOpsSelectedServers", {
                                              count: selectedServerIDs.length,
                                          })
                                        : t("AIOpsAllServers")}
                                    {` · ${t("AIOpsSteps", { count: maxToolRounds })}`}
                                </span>
                            </summary>
                            <div className="grid gap-4 border-t p-3 lg:grid-cols-2">
                                <div className="space-y-2">
                                    <div>
                                        <Label>{t("AIOpsTargetServers")}</Label>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {t("AIOpsTargetServersHint")}
                                        </p>
                                    </div>
                                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-md border bg-background p-2">
                                        {!servers?.length ? (
                                            <div className="px-1 py-2 text-xs text-muted-foreground">
                                                {t("NoResults")}
                                            </div>
                                        ) : (
                                            servers.map((server) => {
                                                const checked = selectedServerIDs.includes(
                                                    server.id,
                                                )
                                                return (
                                                    <label
                                                        key={server.id}
                                                        className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1.5 text-sm hover:bg-muted"
                                                    >
                                                        <Checkbox
                                                            checked={checked}
                                                            onCheckedChange={(value) =>
                                                                setSelectedServerIDs((current) =>
                                                                    value === true
                                                                        ? [...current, server.id]
                                                                        : current.filter(
                                                                              (id) =>
                                                                                  id !== server.id,
                                                                          ),
                                                                )
                                                            }
                                                        />
                                                        <Server className="h-3.5 w-3.5 text-muted-foreground" />
                                                        <span className="truncate">
                                                            {server.name}
                                                        </span>
                                                    </label>
                                                )
                                            })
                                        )}
                                    </div>
                                    {selectedServerIDs.length > 0 && (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="h-7 px-2 text-xs"
                                            onClick={() => setSelectedServerIDs([])}
                                        >
                                            {t("AIOpsClearServerSelection")}
                                        </Button>
                                    )}
                                </div>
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
                                onChange={(e) => setMessage(e.target.value)}
                            />
                            <Button
                                className="shrink-0"
                                onClick={submit}
                                disabled={submitting || !modelID}
                            >
                                <Send className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    )
}

function ChatBubble({ line }: { line: ChatLine }) {
    const { t } = useTranslation()
    const isUser = line.role === "user"
    const isTool = line.role === "tool"
    return (
        <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
            <div
                className={`min-w-0 max-w-[88%] overflow-hidden rounded-md border px-3 py-2 text-sm [overflow-wrap:anywhere] ${
                    isUser
                        ? "bg-primary text-primary-foreground"
                        : isTool
                          ? "bg-muted font-mono text-xs"
                          : "bg-background"
                }`}
            >
                <div className="mb-1 text-[11px] font-medium opacity-70">
                    {isUser ? t("You") : isTool ? t("AIToolCalls") : t("AIAnswer")}
                </div>
                {line.reasoning && (
                    <details className="mb-2 rounded border bg-muted/40 px-2 py-1.5">
                        <summary className="cursor-pointer text-xs font-medium">
                            {t("AIReasoning")}
                        </summary>
                        <div className="mt-2 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                            {line.reasoning}
                        </div>
                    </details>
                )}
                <div className="whitespace-pre-wrap break-words">{line.content}</div>
            </div>
        </div>
    )
}

function LiveTerminalPanel({ initialServerID }: { initialServerID?: string }) {
    const { t } = useTranslation()
    const { data: servers } = useSWR<ModelServer[]>("/api/v1/server", getServers)
    const [serverID, setServerID] = useState(initialServerID || "")
    const [connectionAttempt, setConnectionAttempt] = useState(0)
    const [connectionState, setConnectionState] = useState<TerminalConnectionState>("disconnected")
    const [sessionClosed, setSessionClosed] = useState(false)
    const terminalContainerRef = useRef<HTMLDivElement>(null)
    const serverOptions = useMemo(() => servers ?? [], [servers])
    const terminal = useTerminal(serverID ? Number(serverID) : undefined, connectionAttempt)
    const selectedServer = serverOptions.find((server) => String(server.id) === serverID)

    useEffect(() => {
        if (serverID && serverOptions.some((server) => String(server.id) === serverID)) return
        if (serverOptions.length > 0) setServerID(String(serverOptions[0].id))
    }, [serverID, serverOptions])

    useEffect(() => {
        setSessionClosed(false)
        setConnectionState(serverID ? "connecting" : "disconnected")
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
                    <Select value={serverID} onValueChange={setServerID}>
                        <SelectTrigger className="w-full min-w-44 sm:w-64">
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
    return (
        <Badge variant="outline" className="gap-1.5 font-normal">
            {connecting ? (
                <LoaderCircle className="h-3 w-3 animate-spin" />
            ) : connected ? (
                <Wifi className="h-3 w-3 text-emerald-500" />
            ) : (
                <WifiOff className="h-3 w-3 text-red-500" />
            )}
            {t(
                connecting
                    ? "AITerminalConnecting"
                    : connected
                      ? "AITerminalConnected"
                      : "AITerminalDisconnected",
            )}
        </Badge>
    )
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
