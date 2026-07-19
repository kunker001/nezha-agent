import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { DeployScript, DeployScriptMode, DeployTargetScriptInput, ModelServer } from "@/types"
import { Trash2 } from "lucide-react"
import { useMemo, useState } from "react"

interface Props {
    servers: ModelServer[]
    scripts: DeployScript[]
    value: DeployTargetScriptInput[]
    onChange: (value: DeployTargetScriptInput[]) => void
    hasCommonScript?: boolean
}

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

const modeLabels: Record<DeployScriptMode, string> = {
    common: "仅执行公共流程",
    prepend: "先执行差异，再执行公共流程",
    append: "先执行公共流程，再执行差异",
    replace: "完全使用服务器专属流程",
}

function isCompatible(server: ModelServer) {
    const platform = (server.host?.platform || "").toLowerCase()
    const version = (server.host?.version || "").replace(/^v/, "").split(".").map(Number)
    const versionOK = (version[0] || 0) > 2 || ((version[0] || 0) === 2 && (version[1] || 0) >= 1)
    return linuxMarkers.some((marker) => platform.includes(marker)) && versionOK
}

export function DeployTargetMapping({
    servers,
    scripts,
    value,
    onChange,
    hasCommonScript = false,
}: Props) {
    const [search, setSearch] = useState("")
    const selected = useMemo(() => new Set(value.map((item) => item.server_id)), [value])
    const scriptsForServer = (serverID: number) =>
        scripts.filter((script) => !script.server_id || script.server_id === serverID)
    const addServer = (serverID: number) => {
        if (selected.has(serverID)) return
        const availableScripts = scriptsForServer(serverID)
        onChange([
            ...value,
            {
                server_id: serverID,
                script_mode: hasCommonScript ? "common" : "replace",
                script_source: availableScripts.length ? "library" : "inline",
                script_id: availableScripts[0]?.id,
                script_name: availableScripts.length ? undefined : "服务器差异脚本",
            },
        ])
    }
    const update = (serverID: number, patch: Partial<DeployTargetScriptInput>) =>
        onChange(value.map((item) => (item.server_id === serverID ? { ...item, ...patch } : item)))

    return (
        <div className="space-y-4">
            <div className="space-y-2">
                <div>
                    <h3 className="text-sm font-semibold">服务器差异</h3>
                    <p className="text-xs text-muted-foreground">
                        默认仅执行公共流程；只为历史环境不同的服务器补充前置、后置或替代脚本。
                    </p>
                </div>
                <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="搜索服务器"
                />
                <div className="max-h-36 overflow-auto rounded-md border p-2">
                    {servers
                        .filter((server) =>
                            server.name.toLowerCase().includes(search.toLowerCase()),
                        )
                        .map((server) => (
                            <button
                                type="button"
                                key={server.id}
                                disabled={selected.has(server.id) || !isCompatible(server)}
                                onClick={() => addServer(server.id)}
                                className="flex w-full items-center justify-between rounded p-2 text-left hover:bg-muted disabled:opacity-40"
                            >
                                <span>{server.name}</span>
                                <span className="text-xs text-muted-foreground">
                                    {server.host?.platform || "未知"} ·{" "}
                                    {server.host?.version || "未知版本"}
                                    {selected.has(server.id)
                                        ? " · 已添加"
                                        : !isCompatible(server)
                                            ? " · 不支持"
                                            : ""}
                                </span>
                            </button>
                        ))}
                </div>
            </div>
            <div className="space-y-3">
                {value.map((item) => {
                    const server = servers.find((candidate) => candidate.id === item.server_id)
                    const availableScripts = scriptsForServer(item.server_id)
                    const mode = item.script_mode || "replace"
                    const needsServerScript = mode !== "common"
                    return (
                        <div key={item.server_id} className="space-y-3 rounded-md border p-4">
                            <div className="flex items-center justify-between gap-3">
                                <div className="flex min-w-0 items-center gap-2">
                                    <b className="truncate">
                                        {server?.name || `#${item.server_id}`}
                                    </b>
                                    <Badge variant="outline">{modeLabels[mode]}</Badge>
                                </div>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label="移除服务器"
                                    onClick={() =>
                                        onChange(
                                            value.filter(
                                                (candidate) =>
                                                    candidate.server_id !== item.server_id,
                                            ),
                                        )
                                    }
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                            <div>
                                <Label>执行策略</Label>
                                <select
                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                    value={mode}
                                    onChange={(event) =>
                                        update(item.server_id, {
                                            script_mode: event.target.value as DeployScriptMode,
                                        })
                                    }
                                >
                                    {hasCommonScript && (
                                        <>
                                            <option value="common">仅执行公共流程</option>
                                            <option value="prepend">差异脚本前置</option>
                                            <option value="append">差异脚本后置</option>
                                        </>
                                    )}
                                    <option value="replace">完全替换公共流程</option>
                                </select>
                            </div>
                            {needsServerScript && (
                                <>
                                    <div className="grid gap-3 md:grid-cols-2">
                                        <div>
                                            <Label>差异脚本来源</Label>
                                            <select
                                                className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                                value={item.script_source}
                                                onChange={(event) =>
                                                    update(item.server_id, {
                                                        script_source: event.target.value as
                                                            | "library"
                                                            | "inline",
                                                        script_id:
                                                            event.target.value === "library"
                                                                ? availableScripts[0]?.id
                                                                : undefined,
                                                        script_name:
                                                            event.target.value === "inline"
                                                                ? "服务器差异脚本"
                                                                : undefined,
                                                        script_content: "",
                                                    })
                                                }
                                            >
                                                <option value="library">脚本库</option>
                                                <option value="inline">直接编写</option>
                                            </select>
                                        </div>
                                        {item.script_source === "library" ? (
                                            <div>
                                                <Label>指定脚本</Label>
                                                <select
                                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                                    value={item.script_id || ""}
                                                    onChange={(event) =>
                                                        update(item.server_id, {
                                                            script_id: Number(event.target.value),
                                                        })
                                                    }
                                                >
                                                    <option value="">请选择</option>
                                                    {availableScripts.map((script) => (
                                                        <option key={script.id} value={script.id}>
                                                            {script.name}
                                                            {script.server_id
                                                                ? "（服务器专用）"
                                                                : ""}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        ) : (
                                            <div>
                                                <Label>脚本名称</Label>
                                                <Input
                                                    value={item.script_name || ""}
                                                    onChange={(event) =>
                                                        update(item.server_id, {
                                                            script_name: event.target.value,
                                                        })
                                                    }
                                                />
                                            </div>
                                        )}
                                    </div>
                                    {item.script_source === "inline" && (
                                        <div>
                                            <Label>Shell 差异脚本</Label>
                                            <Textarea
                                                className="min-h-32 font-mono"
                                                value={item.script_content || ""}
                                                onChange={(event) =>
                                                    update(item.server_id, {
                                                        script_content: event.target.value,
                                                    })
                                                }
                                            />
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    )
                })}
                {value.length === 0 && (
                    <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                        请至少添加一台服务器
                    </p>
                )}
            </div>
        </div>
    )
}
