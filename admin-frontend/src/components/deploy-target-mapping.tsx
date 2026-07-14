import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { DeployScript, DeployTargetScriptInput, ModelServer } from "@/types"
import { Trash2 } from "lucide-react"
import { useMemo, useState } from "react"

interface Props {
    servers: ModelServer[]
    scripts: DeployScript[]
    value: DeployTargetScriptInput[]
    onChange: (value: DeployTargetScriptInput[]) => void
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

function isCompatible(server: ModelServer) {
    const platform = (server.host?.platform || "").toLowerCase()
    const version = (server.host?.version || "").replace(/^v/, "").split(".").map(Number)
    const versionOK = (version[0] || 0) > 2 || ((version[0] || 0) === 2 && (version[1] || 0) >= 1)
    return linuxMarkers.some((marker) => platform.includes(marker)) && versionOK
}

export function DeployTargetMapping({ servers, scripts, value, onChange }: Props) {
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
                script_source: availableScripts.length ? "library" : "inline",
                script_id: availableScripts[0]?.id,
                script_name: availableScripts.length ? undefined : "临时脚本",
            },
        ])
    }
    const update = (serverID: number, patch: Partial<DeployTargetScriptInput>) =>
        onChange(value.map((item) => (item.server_id === serverID ? { ...item, ...patch } : item)))

    return (
        <div className="space-y-4">
            <div className="space-y-2">
                <Label>添加服务器</Label>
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
                    return (
                        <div key={item.server_id} className="space-y-3 rounded-md border p-4">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <b>{server?.name || `#${item.server_id}`}</b>
                                    <Badge variant="outline">服务器专用脚本</Badge>
                                </div>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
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
                            <div className="grid gap-3 md:grid-cols-2">
                                <div>
                                    <Label>脚本方式</Label>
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
                                                        ? "临时脚本"
                                                        : undefined,
                                                script_content: "",
                                            })
                                        }
                                    >
                                        <option value="library">脚本库</option>
                                        <option value="inline">临时脚本</option>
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
                                                    {script.server_id ? "（服务器专用）" : ""}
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
                                    <Label>Shell 脚本</Label>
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
                        </div>
                    )
                })}
                {value.length === 0 && (
                    <p className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                        请至少添加一台服务器并指定脚本
                    </p>
                )}
            </div>
        </div>
    )
}
