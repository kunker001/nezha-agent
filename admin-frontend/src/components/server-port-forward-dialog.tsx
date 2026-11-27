import { createPortForward, deletePortForward, updatePortForward } from "@/api/port_forward"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { ModelPortForward, ModelServer } from "@/types"
import { ArrowLeftRight, Pencil, Plus, Trash2 } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

interface ServerPortForwardDialogProps {
    server: ModelServer | null
    rules: ModelPortForward[]
    open: boolean
    onOpenChange: (open: boolean) => void
    onMutate: () => Promise<unknown>
}

interface RuleDraft {
    id?: number
    name: string
    listen_port: string
    target_host: string
    enabled: boolean
}

const EMPTY_DRAFT: RuleDraft = {
    name: "",
    listen_port: "",
    target_host: "127.0.0.1:",
    enabled: true,
}

export function ServerPortForwardDialog({
    server,
    rules,
    open,
    onOpenChange,
    onMutate,
}: ServerPortForwardDialogProps) {
    const { t } = useTranslation()
    const [editing, setEditing] = useState<RuleDraft | null>(null)
    const [saving, setSaving] = useState(false)
    const [busyId, setBusyId] = useState<number | null>(null)

    if (!server) return null

    const handleToggle = async (rule: ModelPortForward, enabled: boolean) => {
        setBusyId(rule.id)
        try {
            await updatePortForward(rule.id, {
                name: rule.name,
                server_id: rule.server_id,
                listen_port: rule.listen_port,
                target_host: rule.target_host,
                enabled,
            })
            await onMutate()
            toast.success(enabled ? "已开启端口转发" : "已关闭端口转发")
        } catch (err) {
            toast.error(t("Error"), {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setBusyId(null)
        }
    }

    const handleDelete = async (rule: ModelPortForward) => {
        setBusyId(rule.id)
        try {
            await deletePortForward([rule.id])
            if (editing?.id === rule.id) {
                setEditing(null)
            }
            await onMutate()
            toast.success("已删除端口转发规则")
        } catch (err) {
            toast.error(t("Error"), {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setBusyId(null)
        }
    }

    const handleSave = async () => {
        if (!editing) return
        const name = editing.name.trim()
        const port = parseInt(editing.listen_port, 10)
        const target = editing.target_host.trim()
        if (!name) {
            toast.error("请输入规则名称")
            return
        }
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            toast.error("监听端口必须为 1–65535 之间的整数")
            return
        }
        if (!target) {
            toast.error("请输入目标服务地址，例如 127.0.0.1:80")
            return
        }

        setSaving(true)
        try {
            const payload = {
                name,
                server_id: server.id,
                listen_port: port,
                target_host: target,
                enabled: editing.enabled,
            }
            if (editing.id) {
                await updatePortForward(editing.id, payload)
                toast.success("已更新端口转发规则")
            } else {
                await createPortForward(payload)
                toast.success("已添加端口转发规则")
            }
            setEditing(null)
            await onMutate()
        } catch (err) {
            toast.error(t("Error"), {
                description: err instanceof Error ? err.message : String(err),
            })
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) setEditing(null)
                onOpenChange(next)
            }}
        >
            <DialogContent className="sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <ArrowLeftRight className="h-4 w-4" />
                        {t("PortForward")} — {server.name} (#{server.id})
                    </DialogTitle>
                    <DialogDescription>
                        快捷管理该服务器的端口转发规则（开启、关闭、新增、修改或删除）。
                    </DialogDescription>
                </DialogHeader>

                <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                        <span className="text-xs text-muted-foreground">
                            共 {rules.length} 条规则，已开启 {rules.filter((r) => r.enabled).length} 条
                        </span>
                        {!editing && (
                            <Button
                                size="sm"
                                onClick={() => setEditing({ ...EMPTY_DRAFT })}
                            >
                                <Plus className="h-3.5 w-3.5 mr-1" />
                                添加转发
                            </Button>
                        )}
                    </div>

                    {editing && (
                        <div className="rounded-md border bg-muted/30 p-3 flex flex-col gap-3">
                            <div className="text-xs font-medium">
                                {editing.id ? `编辑规则 #${editing.id}` : "新增端口转发规则"}
                            </div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                                <div className="flex flex-col gap-1.5">
                                    <Label className="text-xs">{t("Name")}</Label>
                                    <Input
                                        className="h-8 text-xs"
                                        placeholder="例如 Web / SSH"
                                        value={editing.name}
                                        onChange={(e) =>
                                            setEditing({ ...editing, name: e.target.value })
                                        }
                                    />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <Label className="text-xs">{t("ListenPort")}</Label>
                                    <Input
                                        type="number"
                                        min={1}
                                        max={65535}
                                        className="h-8 font-mono text-xs"
                                        placeholder="如 18080"
                                        value={editing.listen_port}
                                        onChange={(e) =>
                                            setEditing({ ...editing, listen_port: e.target.value })
                                        }
                                    />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <Label className="text-xs">{t("TargetService")}</Label>
                                    <Input
                                        className="h-8 font-mono text-xs"
                                        placeholder="如 127.0.0.1:80"
                                        value={editing.target_host}
                                        onChange={(e) =>
                                            setEditing({ ...editing, target_host: e.target.value })
                                        }
                                    />
                                </div>
                            </div>
                            <div className="flex items-center justify-between pt-1">
                                <label className="flex items-center gap-2 text-xs cursor-pointer">
                                    <Switch
                                        checked={editing.enabled}
                                        onCheckedChange={(checked) =>
                                            setEditing({ ...editing, enabled: checked })
                                        }
                                    />
                                    <span>{t("Enabled")}</span>
                                </label>
                                <div className="flex items-center gap-2">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={saving}
                                        onClick={() => setEditing(null)}
                                    >
                                        {t("Cancel")}
                                    </Button>
                                    <Button
                                        size="sm"
                                        disabled={saving}
                                        onClick={() => void handleSave()}
                                    >
                                        {saving ? "保存中..." : t("Confirm")}
                                    </Button>
                                </div>
                            </div>
                        </div>
                    )}

                    {rules.length === 0 ? (
                        <div className="rounded-md border border-dashed py-8 text-center text-xs text-muted-foreground">
                            该服务器暂未配置端口转发规则，点击右上角「添加转发」即可快速创建。
                        </div>
                    ) : (
                        <div className="max-h-72 overflow-y-auto rounded-md border divide-y">
                            {rules.map((rule) => (
                                <div
                                    key={rule.id}
                                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-muted/40"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <Switch
                                            checked={rule.enabled}
                                            disabled={busyId === rule.id}
                                            onCheckedChange={(checked) =>
                                                void handleToggle(rule, checked)
                                            }
                                        />
                                        <div className="min-w-0">
                                            <div className="font-medium truncate">{rule.name}</div>
                                            <div className="font-mono text-[11px] text-muted-foreground truncate">
                                                :{rule.listen_port} → {rule.target_host}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7"
                                            disabled={busyId === rule.id}
                                            onClick={() =>
                                                setEditing({
                                                    id: rule.id,
                                                    name: rule.name,
                                                    listen_port: String(rule.listen_port),
                                                    target_host: rule.target_host,
                                                    enabled: rule.enabled,
                                                })
                                            }
                                            title="修改"
                                        >
                                            <Pencil className="h-3.5 w-3.5" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7 text-destructive hover:text-destructive"
                                            disabled={busyId === rule.id}
                                            onClick={() => void handleDelete(rule)}
                                            title="删除"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
