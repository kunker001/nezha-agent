import { swrFetcher } from "@/api/api"
import {
    copyDeployRelease,
    createDeployRelease,
    createDeployScript,
    deleteDeployReleases,
    deleteDeployScripts,
    runDeployRelease,
    updateDeployScript,
} from "@/api/deploy"
import { DeployReleaseDialog } from "@/components/deploy-release-dialog"
import { DeployTemplatesPanel } from "@/components/deploy-templates-panel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useMainStore } from "@/hooks/useMainStore"
import { isServerOnline } from "@/lib/server-status"
import {
    DeployRelease,
    DeployReleaseMetadata,
    DeployScript,
    DeployScriptMode,
    DeployTemplate,
    ModelServer,
} from "@/types"
import { Copy, Eye, FileUp, Play, Plus, Trash2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import useSWR from "swr"

const statusText: Record<string, string> = {
    pending: "待发布",
    running: "发布中",
    succeeded: "成功",
    partially_failed: "部分失败",
    failed: "失败",
}

const phaseText: Record<string, string> = {
    waiting: "等待",
    preparing: "准备文件",
    transferring: "传输",
    verifying: "校验",
    extracting: "解压",
    executing: "执行脚本",
    finished: "完成",
}
const scriptModeText: Record<DeployScriptMode, string> = {
    common: "仅公共流程",
    prepend: "差异前置",
    append: "差异后置",
    replace: "完全替换",
}

function composeDeployScriptSnapshot(
    commonScript: string,
    serverScript: string,
    mode: DeployScriptMode,
) {
    if (mode === "common") return commonScript
    if (mode === "prepend") return [serverScript, commonScript].filter(Boolean).join("\n\n")
    if (mode === "append") return [commonScript, serverScript].filter(Boolean).join("\n\n")
    return serverScript
}

function compareAgentVersion(left: string, right: string) {
    const parse = (value: string) =>
        value
            .replace(/^v/, "")
            .split(/[+-]/)[0]
            .split(".")
            .slice(0, 3)
            .map((part) => Number.parseInt(part, 10) || 0)
    const a = parse(left)
    const b = parse(right)
    for (let i = 0; i < 3; i += 1) {
        if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0)
    }
    return 0
}

function isLinuxPlatform(platform: string) {
    const value = platform.trim().toLowerCase()
    const linuxMarkers = [
        "linux",
        "ubuntu",
        "debian",
        "raspbian",
        "centos",
        "fedora",
        "rhel",
        "red hat",
        "rocky",
        "alma",
        "alpine",
        "arch",
        "manjaro",
        "gentoo",
        "suse",
        "nixos",
        "kali",
        "oracle",
        "amzn",
        "amazon",
        "void",
        "deepin",
        "uos",
        "anolis",
        "opencloudos",
        "tencentos",
        "openeuler",
    ]
    return value.length > 0 && linuxMarkers.some((marker) => value.includes(marker))
}

export function ReleaseDialog({
    open,
    onOpenChange,
    scripts,
    servers,
    onCreated,
}: {
    open: boolean
    onOpenChange: (v: boolean) => void
    scripts: DeployScript[]
    servers: ModelServer[]
    onCreated: () => void
}) {
    const profile = useMainStore((store) => store.profile)
    const isAdmin = profile?.role === 0
    const [step, setStep] = useState(1)
    const [name, setName] = useState("")
    const [sourceType, setSourceType] = useState<"upload" | "local_path">("upload")
    const [localPath, setLocalPath] = useState("")
    const [file, setFile] = useState<File>()
    const [targetPath, setTargetPath] = useState("")
    const [serverIDs, setServerIDs] = useState<number[]>([])
    const [scriptSource, setScriptSource] = useState<"library" | "inline">("library")
    const [scriptID, setScriptID] = useState<number>(0)
    const [scriptName, setScriptName] = useState("临时脚本")
    const [scriptContent, setScriptContent] = useState("")
    const [timeout, setTimeoutValue] = useState(300)
    const [submitting, setSubmitting] = useState(false)
    const [uploadProgress, setUploadProgress] = useState(0)
    const [serverSearch, setServerSearch] = useState("")

    /* eslint-disable react-hooks/set-state-in-effect -- reset the legacy wizard when it closes. */
    useEffect(() => {
        if (!open) setStep(1)
        if (!open) setUploadProgress(0)
    }, [open])
    /* eslint-enable react-hooks/set-state-in-effect */

    const validateStep = () => {
        if (
            step === 1 &&
            (!name.trim() ||
                !targetPath.trim() ||
                (sourceType === "upload" ? !file : !localPath.trim()))
        )
            return "请完整填写发布信息"
        if (step === 2 && serverIDs.length === 0) return "请至少选择一台服务器"
        if (step === 3 && (scriptSource === "library" ? !scriptID : !scriptContent.trim()))
            return "请选择或填写发布脚本"
        return ""
    }

    const next = () => {
        const error = validateStep()
        if (error) return toast.error(error)
        setStep((v) => Math.min(4, v + 1))
    }

    const submit = async () => {
        const metadata: DeployReleaseMetadata = {
            name,
            source_type: sourceType,
            local_path: sourceType === "local_path" ? localPath : undefined,
            target_path: targetPath,
            server_ids: serverIDs,
            script_source: scriptSource,
            script_id: scriptSource === "library" ? scriptID : undefined,
            script_name: scriptSource === "inline" ? scriptName : undefined,
            script_content: scriptSource === "inline" ? scriptContent : undefined,
            timeout_seconds: timeout,
        }
        try {
            setSubmitting(true)
            await createDeployRelease(
                metadata,
                sourceType === "upload" ? file : undefined,
                setUploadProgress,
            )
            toast.success("发布单已创建")
            onOpenChange(false)
            onCreated()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "创建失败")
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl">
                <DialogHeader>
                    <DialogTitle>新建发布 · 第 {step}/4 步</DialogTitle>
                </DialogHeader>
                <div className="min-h-80 space-y-4 py-2">
                    {step === 1 && (
                        <>
                            <div>
                                <Label>发布名称</Label>
                                <Input
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                    placeholder="订单服务发布"
                                />
                            </div>
                            <div>
                                <Label>文件来源</Label>
                                <select
                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                    value={sourceType}
                                    onChange={(e) =>
                                        setSourceType(e.target.value as typeof sourceType)
                                    }
                                >
                                    <option value="upload">发布时上传</option>
                                    {isAdmin && (
                                        <option value="local_path">Dashboard 本地路径</option>
                                    )}
                                </select>
                            </div>
                            {sourceType === "upload" ? (
                                <div>
                                    <Label>上传文件（最大 100 MiB）</Label>
                                    <Input
                                        type="file"
                                        onChange={(e) => setFile(e.target.files?.[0])}
                                    />
                                </div>
                            ) : (
                                <div>
                                    <Label>本地文件或目录</Label>
                                    <Input
                                        value={localPath}
                                        onChange={(e) => setLocalPath(e.target.value)}
                                        placeholder="deploy_local_root 下的相对路径"
                                    />
                                </div>
                            )}
                            <div>
                                <Label>服务器目标路径</Label>
                                <Input
                                    value={targetPath}
                                    onChange={(e) => setTargetPath(e.target.value)}
                                    placeholder="/opt/apps/order/app.tar.gz"
                                />
                            </div>
                            <div>
                                <Label>脚本超时（秒）</Label>
                                <Input
                                    type="number"
                                    min={1}
                                    max={3600}
                                    value={timeout}
                                    onChange={(e) => setTimeoutValue(Number(e.target.value))}
                                />
                            </div>
                        </>
                    )}
                    {step === 2 && (
                        <div className="space-y-2">
                            <Label>选择服务器</Label>
                            <Input
                                value={serverSearch}
                                onChange={(e) => setServerSearch(e.target.value)}
                                placeholder="搜索服务器"
                            />
                            <div className="max-h-64 space-y-2 overflow-auto rounded-md border p-3">
                                {servers
                                    .filter((server) =>
                                        server.name
                                            .toLowerCase()
                                            .includes(serverSearch.toLowerCase()),
                                    )
                                    .map((server) => {
                                        const compatible =
                                            isLinuxPlatform(server.host?.platform || "") &&
                                            compareAgentVersion(
                                                server.host?.version || "",
                                                "2.1.0",
                                            ) >= 0
                                        const active = isServerOnline(server)

                                        return (
                                            <label
                                                key={server.id}
                                                className={`flex items-center justify-between gap-2 rounded p-2 ${compatible ? "hover:bg-muted" : "opacity-50"}`}
                                            >
                                                <span className="flex items-center gap-2">
                                                    <input
                                                        type="checkbox"
                                                        disabled={!compatible}
                                                        checked={serverIDs.includes(server.id)}
                                                        onChange={(e) =>
                                                            setServerIDs((old) =>
                                                                e.target.checked
                                                                    ? [...old, server.id]
                                                                    : old.filter(
                                                                        (id) => id !== server.id,
                                                                    ),
                                                            )
                                                        }
                                                    />
                                                    <span>{server.name}</span>
                                                </span>
                                                <span className="text-xs text-muted-foreground">
                                                    {active ? "在线" : "离线"} ·{" "}
                                                    {server.host?.platform || "未知"} ·{" "}
                                                    {server.host?.version || "未知版本"}
                                                    {!compatible && "（不支持发布）"}
                                                </span>
                                            </label>
                                        )
                                    })}
                                {servers.length === 0 && (
                                    <p className="text-sm text-muted-foreground">暂无可用服务器</p>
                                )}
                            </div>
                        </div>
                    )}
                    {step === 3 && (
                        <>
                            <div>
                                <Label>脚本来源</Label>
                                <select
                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                    value={scriptSource}
                                    onChange={(e) =>
                                        setScriptSource(e.target.value as typeof scriptSource)
                                    }
                                >
                                    <option value="library">脚本库</option>
                                    <option value="inline">临时脚本</option>
                                </select>
                            </div>
                            {scriptSource === "library" ? (
                                <div>
                                    <Label>选择脚本</Label>
                                    <select
                                        className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                        value={scriptID}
                                        onChange={(e) => setScriptID(Number(e.target.value))}
                                    >
                                        <option value={0}>请选择</option>
                                        {scripts.map((script) => (
                                            <option key={script.id} value={script.id}>
                                                {script.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            ) : (
                                <>
                                    <div>
                                        <Label>脚本名称</Label>
                                        <Input
                                            value={scriptName}
                                            onChange={(e) => setScriptName(e.target.value)}
                                        />
                                    </div>
                                    <div>
                                        <Label>Shell 脚本</Label>
                                        <Textarea
                                            className="min-h-48 font-mono"
                                            value={scriptContent}
                                            onChange={(e) => setScriptContent(e.target.value)}
                                            placeholder={'#!/bin/sh\necho "$NEZHA_TARGET_PATH"'}
                                        />
                                    </div>
                                </>
                            )}
                        </>
                    )}
                    {step === 4 && (
                        <div className="space-y-3 rounded-md border p-4 text-sm">
                            <p>
                                <b>名称：</b>
                                {name}
                            </p>
                            <p>
                                <b>来源：</b>
                                {sourceType === "upload" ? file?.name : localPath}
                            </p>
                            <p>
                                <b>目标：</b>
                                {targetPath}
                            </p>
                            <p>
                                <b>服务器：</b>
                                {servers
                                    .filter((s) => serverIDs.includes(s.id))
                                    .map((s) => s.name)
                                    .join("、")}
                            </p>
                            <p>
                                <b>脚本：</b>
                                {scriptSource === "library"
                                    ? scripts.find((s) => s.id === scriptID)?.name
                                    : scriptName}
                            </p>
                            <p className="text-muted-foreground">
                                保存后发布单处于“待发布”，需要在列表中点击开始。
                            </p>
                        </div>
                    )}
                </div>
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => (step === 1 ? onOpenChange(false) : setStep(step - 1))}
                    >
                        {step === 1 ? "取消" : "上一步"}
                    </Button>
                    {step < 4 ? (
                        <Button onClick={next}>下一步</Button>
                    ) : (
                        <Button disabled={submitting} onClick={submit}>
                            {submitting ? `上传并保存 ${uploadProgress}%` : "保存发布单"}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function ReleaseDetail({
    id,
    open,
    onOpenChange,
    servers,
}: {
    id?: number
    open: boolean
    onOpenChange: (v: boolean) => void
    servers: ModelServer[]
}) {
    const { data } = useSWR<DeployRelease>(
        open && id ? `/api/v1/deploy/releases/${id}` : null,
        swrFetcher,
        { refreshInterval: (latest) => (latest?.status === "running" ? 2000 : 0) },
    )
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-4xl">
                <DialogHeader>
                    <DialogTitle>{data?.name || "发布详情"}</DialogTitle>
                </DialogHeader>
                <div className="max-h-[70vh] space-y-3 overflow-auto">
                    {data && (
                        <div className="flex gap-2 text-sm">
                            <Badge>{statusText[data.status]}</Badge>
                            <span>
                                {data.source_name} → {data.target_path}
                            </span>
                        </div>
                    )}
                    {data?.error && (
                        <p className="rounded bg-destructive/10 p-3 text-sm text-destructive">
                            {data.error}
                        </p>
                    )}
                    {data?.targets?.map((target) => {
                        const scriptMode =
                            target.script_mode || (target.script_content ? "replace" : "common")
                        const effectiveScriptSource = target.script_source || data.script_source
                        const effectiveScriptName =
                            scriptMode === "common"
                                ? data.script_name
                                : target.script_name || data.script_name
                        const effectiveScriptContent = composeDeployScriptSnapshot(
                            data.script_content || "",
                            target.script_content || "",
                            scriptMode,
                        )
                        return (
                            <Card key={target.id}>
                                <CardHeader className="py-3">
                                    <CardTitle className="flex items-center justify-between text-base">
                                        <span>{target.server_name}</span>
                                        <span className="flex gap-2">
                                            <Badge variant="outline">
                                                {isServerOnline(
                                                    servers.find(
                                                        (server) => server.id === target.server_id,
                                                    ) || { last_active: "" },
                                                )
                                                    ? "在线"
                                                    : "离线"}
                                            </Badge>
                                            <Badge variant="outline">
                                                {phaseText[target.phase] || target.phase}
                                            </Badge>
                                            <Badge>
                                                {statusText[target.status] || target.status}
                                            </Badge>
                                        </span>
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-2 text-sm">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Badge variant="outline">
                                            {scriptModeText[scriptMode]}
                                        </Badge>
                                        {scriptMode !== "common" && (
                                            <Badge variant="outline">
                                                {effectiveScriptSource === "inline"
                                                    ? "临时脚本"
                                                    : "脚本库"}
                                            </Badge>
                                        )}
                                        <b>{effectiveScriptName}</b>
                                        {target.change_kind &&
                                            target.change_kind !== "unchanged" && (
                                            <Badge variant="outline">
                                                {target.change_kind === "server_added"
                                                    ? "本次新增服务器"
                                                    : "脚本已替换"}
                                            </Badge>
                                        )}
                                    </div>
                                    {effectiveScriptContent && (
                                        <details>
                                            <summary className="cursor-pointer text-muted-foreground">
                                                查看实际组合后的执行脚本
                                            </summary>
                                            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">
                                                {effectiveScriptContent}
                                            </pre>
                                        </details>
                                    )}
                                    {target.bytes_transferred > 0 && (
                                        <p>
                                            已传输{" "}
                                            {(target.bytes_transferred / 1024 / 1024).toFixed(2)}{" "}
                                            MiB · SHA-256 {target.artifact_sha256}
                                        </p>
                                    )}
                                    {target.duration_ms ? (
                                        <p>脚本耗时 {target.duration_ms} ms</p>
                                    ) : null}
                                    {target.exit_code !== undefined && target.exit_code !== null ? (
                                        <p>退出码 {target.exit_code}</p>
                                    ) : null}
                                    {target.error && (
                                        <p className="text-destructive">{target.error}</p>
                                    )}
                                    {(target.stdout || target.stderr) && (
                                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">
                                            {target.stdout}
                                            {target.stderr && `\n[stderr]\n${target.stderr}`}
                                            {(target.stdout_truncated || target.stderr_truncated) &&
                                                "\n…输出已截断"}
                                        </pre>
                                    )}
                                </CardContent>
                            </Card>
                        )
                    })}
                    {!!data?.removed_server_ids?.length && (
                        <div className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                            本次从模板移除的服务器：
                            {data.removed_server_ids
                                .map(
                                    (id) =>
                                        servers.find((server) => server.id === id)?.name ||
                                        `#${id}`,
                                )
                                .join("、")}
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}

function ScriptDialog({
    open,
    onOpenChange,
    script,
    servers,
    onSaved,
}: {
    open: boolean
    onOpenChange: (v: boolean) => void
    script?: DeployScript
    servers: ModelServer[]
    onSaved: () => void
}) {
    const [name, setName] = useState("")
    const [description, setDescription] = useState("")
    const [content, setContent] = useState("")
    const [serverID, setServerID] = useState(0)
    /* eslint-disable react-hooks/set-state-in-effect -- hydrate the script dialog from the selected row. */
    useEffect(() => {
        setName(script?.name || "")
        setDescription(script?.description || "")
        setContent(script?.content || "")
        setServerID(script?.server_id || 0)
    }, [script, open])
    /* eslint-enable react-hooks/set-state-in-effect */
    const save = async () => {
        try {
            if (!name.trim() || !content.trim()) return toast.error("名称和脚本不能为空")
            const data = { name, description, content, server_id: serverID || undefined }
            if (script) {
                await updateDeployScript(script.id, data)
            } else {
                await createDeployScript(data)
            }
            toast.success("脚本已保存")
            onOpenChange(false)
            onSaved()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "保存失败")
        }
    }
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-2xl">
                <DialogHeader>
                    <DialogTitle>{script ? "编辑脚本" : "新建脚本"}</DialogTitle>
                </DialogHeader>
                <div className="space-y-3">
                    <div>
                        <Label>名称</Label>
                        <Input value={name} onChange={(e) => setName(e.target.value)} />
                    </div>
                    <div>
                        <Label>备注</Label>
                        <Input
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                        />
                    </div>
                    <div>
                        <Label>脚本适用范围</Label>
                        <select
                            className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                            value={serverID}
                            onChange={(event) => setServerID(Number(event.target.value))}
                        >
                            <option value={0}>通用脚本（所有服务器可用）</option>
                            {servers.map((server) => (
                                <option key={server.id} value={server.id}>
                                    {server.name}（服务器专用）
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <Label>Shell 内容</Label>
                        <Textarea
                            className="min-h-64 font-mono"
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                        />
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        取消
                    </Button>
                    <Button onClick={save}>保存</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

export default function DeployPage() {
    const { data: servers = [] } = useSWR<ModelServer[]>("/api/v1/server", swrFetcher, {
        refreshInterval: 10000,
    })
    const { data: releases = [], mutate: mutateReleases } = useSWR<DeployRelease[]>(
        "/api/v1/deploy/releases",
        swrFetcher,
        { refreshInterval: (latest) => (latest?.some((r) => r.status === "running") ? 2000 : 0) },
    )
    const { data: scripts = [], mutate: mutateScripts } = useSWR<DeployScript[]>(
        "/api/v1/deploy/scripts",
        swrFetcher,
    )
    const { data: templates = [], mutate: mutateTemplates } = useSWR<DeployTemplate[]>(
        "/api/v1/deploy/templates",
        swrFetcher,
    )
    const [releaseOpen, setReleaseOpen] = useState(false)
    const [detailID, setDetailID] = useState<number>()
    const [scriptOpen, setScriptOpen] = useState(false)
    const [editingScript, setEditingScript] = useState<DeployScript>()
    const [statusFilter, setStatusFilter] = useState("all")
    const summary = useMemo(
        () => ({
            running: releases.filter((r) => r.status === "running").length,
            failed: releases.filter((r) => r.status.includes("failed")).length,
        }),
        [releases],
    )
    const visibleReleases = useMemo(
        () =>
            releases.filter((release) => statusFilter === "all" || release.status === statusFilter),
        [releases, statusFilter],
    )
    const action = async (fn: () => Promise<unknown>, success: string) => {
        try {
            await fn()
            toast.success(success)
            await mutateReleases()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "操作失败")
        }
    }

    return (
        <div className="space-y-5 p-4 md:p-6">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-2xl font-semibold">服务发布</h1>
                    <p className="text-sm text-muted-foreground">
                        批量传输文件并在 Linux 服务器执行发布脚本
                    </p>
                </div>
                <div className="flex gap-2">
                    <Badge variant="outline">运行中 {summary.running}</Badge>
                    <Badge variant="outline">失败 {summary.failed}</Badge>
                </div>
            </div>
            <Tabs defaultValue="templates">
                <TabsList>
                    <TabsTrigger value="templates">发布模板</TabsTrigger>
                    <TabsTrigger value="releases">发布记录</TabsTrigger>
                    <TabsTrigger value="scripts">脚本库</TabsTrigger>
                </TabsList>
                <TabsContent value="templates">
                    <DeployTemplatesPanel
                        templates={templates}
                        servers={servers}
                        scripts={scripts}
                        onChanged={() => mutateTemplates()}
                    />
                </TabsContent>
                <TabsContent value="releases">
                    <Card>
                        <CardHeader className="flex flex-row items-center justify-between">
                            <CardTitle>发布记录</CardTitle>
                            <div className="flex gap-2">
                                <select
                                    className="h-9 rounded-md border bg-background px-3 text-sm"
                                    value={statusFilter}
                                    onChange={(event) => setStatusFilter(event.target.value)}
                                >
                                    <option value="all">全部状态</option>
                                    {Object.entries(statusText).map(([value, label]) => (
                                        <option key={value} value={value}>
                                            {label}
                                        </option>
                                    ))}
                                </select>
                                <Button onClick={() => setReleaseOpen(true)}>
                                    <Plus className="mr-2 h-4 w-4" />
                                    新建发布
                                </Button>
                            </div>
                        </CardHeader>
                        <CardContent>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="border-b text-left">
                                            <th className="p-3">名称</th>
                                            <th>文件 / 目标路径</th>
                                            <th>服务器</th>
                                            <th>脚本</th>
                                            <th>状态</th>
                                            <th className="text-right">操作</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {visibleReleases.map((release) => (
                                            <tr key={release.id} className="border-b">
                                                <td className="p-3 font-medium">
                                                    {release.name}
                                                    <div className="text-xs text-muted-foreground">
                                                        {new Date(
                                                            release.created_at,
                                                        ).toLocaleString()}
                                                    </div>
                                                </td>
                                                <td>
                                                    {release.source_name}
                                                    <div className="max-w-72 truncate text-xs text-muted-foreground">
                                                        {release.target_path}
                                                    </div>
                                                </td>
                                                <td>{release.server_ids.length} 台</td>
                                                <td>
                                                    {release.template_name || release.script_name}
                                                </td>
                                                <td>
                                                    <Badge
                                                        variant={
                                                            release.status === "succeeded"
                                                                ? "default"
                                                                : "outline"
                                                        }
                                                    >
                                                        {statusText[release.status]}
                                                    </Badge>
                                                </td>
                                                <td>
                                                    <div className="flex justify-end gap-1">
                                                        <Button
                                                            size="icon"
                                                            variant="ghost"
                                                            title="详情"
                                                            onClick={() => setDetailID(release.id)}
                                                        >
                                                            <Eye className="h-4 w-4" />
                                                        </Button>
                                                        {release.status === "pending" && (
                                                            <Button
                                                                size="icon"
                                                                variant="ghost"
                                                                title="开始发布"
                                                                onClick={() =>
                                                                    action(
                                                                        () =>
                                                                            runDeployRelease(
                                                                                release.id,
                                                                            ),
                                                                        "发布已开始",
                                                                    )
                                                                }
                                                            >
                                                                <Play className="h-4 w-4" />
                                                            </Button>
                                                        )}
                                                        <Button
                                                            size="icon"
                                                            variant="ghost"
                                                            title="复制"
                                                            onClick={() =>
                                                                action(
                                                                    () =>
                                                                        copyDeployRelease(
                                                                            release.id,
                                                                        ),
                                                                    "已复制为新发布单",
                                                                )
                                                            }
                                                        >
                                                            <Copy className="h-4 w-4" />
                                                        </Button>
                                                        {release.status !== "running" && (
                                                            <Button
                                                                size="icon"
                                                                variant="ghost"
                                                                title="删除"
                                                                onClick={() =>
                                                                    confirm("确定删除该发布单？") &&
                                                                    action(
                                                                        () =>
                                                                            deleteDeployReleases([
                                                                                release.id,
                                                                            ]),
                                                                        "发布单已删除",
                                                                    )
                                                                }
                                                            >
                                                                <Trash2 className="h-4 w-4" />
                                                            </Button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                        {visibleReleases.length === 0 && (
                                            <tr>
                                                <td
                                                    colSpan={6}
                                                    className="p-12 text-center text-muted-foreground"
                                                >
                                                    <FileUp className="mx-auto mb-2 h-8 w-8" />
                                                    暂无发布记录
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </CardContent>
                    </Card>
                </TabsContent>
                <TabsContent value="scripts">
                    <Card>
                        <CardHeader className="flex flex-row items-center justify-between">
                            <CardTitle>脚本库</CardTitle>
                            <Button
                                onClick={() => {
                                    setEditingScript(undefined)
                                    setScriptOpen(true)
                                }}
                            >
                                <Plus className="mr-2 h-4 w-4" />
                                新建脚本
                            </Button>
                        </CardHeader>
                        <CardContent>
                            <div className="grid gap-3 md:grid-cols-2">
                                {scripts.map((script) => (
                                    <div key={script.id} className="rounded-md border p-4">
                                        <div className="flex justify-between">
                                            <div>
                                                <h3 className="font-medium">{script.name}</h3>
                                                <p className="text-sm text-muted-foreground">
                                                    {script.description || "无备注"}
                                                </p>
                                                <Badge variant="outline" className="mt-2">
                                                    {script.server_id
                                                        ? (script.server_name ||
                                                              servers.find(
                                                                  (server) =>
                                                                      server.id ===
                                                                      script.server_id,
                                                              )?.name ||
                                                              "#" + script.server_id) + " 专用"
                                                        : "通用脚本"}
                                                </Badge>
                                            </div>
                                            <div className="flex">
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => {
                                                        setEditingScript(script)
                                                        setScriptOpen(true)
                                                    }}
                                                >
                                                    编辑
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={async () => {
                                                        if (
                                                            !confirm(
                                                                "确定删除该脚本？历史发布不受影响。",
                                                            )
                                                        )
                                                            return
                                                        try {
                                                            await deleteDeployScripts([script.id])
                                                            await mutateScripts()
                                                        } catch (error) {
                                                            toast.error(
                                                                error instanceof Error
                                                                    ? error.message
                                                                    : "删除失败",
                                                            )
                                                        }
                                                    }}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </div>
                                        <pre className="mt-3 max-h-28 overflow-hidden whitespace-pre-wrap rounded bg-muted p-3 text-xs">
                                            {script.content}
                                        </pre>
                                    </div>
                                ))}
                            </div>
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>
            <DeployReleaseDialog
                open={releaseOpen}
                onOpenChange={setReleaseOpen}
                scripts={scripts}
                servers={servers}
                templates={templates}
                onCreated={() => mutateReleases()}
            />
            <ReleaseDetail
                id={detailID}
                open={!!detailID}
                servers={servers}
                onOpenChange={(v) => !v && setDetailID(undefined)}
            />
            <ScriptDialog
                open={scriptOpen}
                onOpenChange={setScriptOpen}
                script={editingScript}
                servers={servers}
                onSaved={() => mutateScripts()}
            />
        </div>
    )
}
