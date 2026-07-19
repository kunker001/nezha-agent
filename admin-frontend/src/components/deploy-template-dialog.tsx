import { createDeployTemplate, updateDeployTemplate } from "@/api/deploy"
import { DeployTargetMapping } from "@/components/deploy-target-mapping"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
    DeployScript,
    DeployScriptSource,
    DeployTargetScriptInput,
    DeployTemplate,
    ModelServer,
} from "@/types"
import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"

interface Props {
    open: boolean
    onOpenChange: (open: boolean) => void
    template?: DeployTemplate
    servers: ModelServer[]
    scripts: DeployScript[]
    onSaved: () => void
}

export function DeployTemplateDialog({
    open,
    onOpenChange,
    template,
    servers,
    scripts,
    onSaved,
}: Props) {
    const [name, setName] = useState("")
    const [description, setDescription] = useState("")
    const [targetPath, setTargetPath] = useState("")
    const [commonScriptSource, setCommonScriptSource] = useState<DeployScriptSource | "">("")
    const [commonScriptID, setCommonScriptID] = useState<number>()
    const [commonScriptName, setCommonScriptName] = useState("")
    const [commonScriptContent, setCommonScriptContent] = useState("")
    const [targets, setTargets] = useState<DeployTargetScriptInput[]>([])
    const [saving, setSaving] = useState(false)
    const commonScripts = useMemo(() => scripts.filter((script) => !script.server_id), [scripts])
    const hasCommonScript = commonScriptSource !== ""

    /* eslint-disable react-hooks/set-state-in-effect -- hydrate the controlled dialog form when it opens. */
    useEffect(() => {
        if (!open) return
        setName(template?.name || "")
        setDescription(template?.description || "")
        setTargetPath(template?.target_path || "")
        setCommonScriptSource(template?.common_script_source || "")
        setCommonScriptID(template?.common_script_id)
        setCommonScriptName(template?.common_script_name || "公共发布流程")
        setCommonScriptContent(template?.common_script_content || "")
        setTargets(
            (template?.targets || []).map((target) => ({
                server_id: target.server_id,
                script_source: target.script_source,
                script_id: target.script_id,
                script_name: target.script_name,
                script_content: target.script_content,
                script_mode: target.script_mode || "replace",
            })),
        )
    }, [open, template])
    /* eslint-enable react-hooks/set-state-in-effect */

    const changeCommonSource = (source: DeployScriptSource | "") => {
        setCommonScriptSource(source)
        setCommonScriptID(source === "library" ? commonScripts[0]?.id : undefined)
        setCommonScriptName(source === "inline" ? commonScriptName || "公共发布流程" : "")
        setCommonScriptContent(source === "inline" ? commonScriptContent : "")
        if (!source) {
            setTargets((items) =>
                items.map((item) => ({ ...item, script_mode: "replace" as const })),
            )
        }
    }

    const targetScriptValid = (target: DeployTargetScriptInput) => {
        if (target.script_mode === "common") return hasCommonScript
        if (
            (target.script_mode === "prepend" || target.script_mode === "append") &&
            !hasCommonScript
        )
            return false
        return target.script_source === "library"
            ? !!target.script_id
            : !!target.script_name?.trim() && !!target.script_content?.trim()
    }

    const save = async () => {
        if (!name.trim() || !targetPath.trim() || targets.length === 0)
            return toast.error("请填写模板名称、目标路径并配置服务器")
        if (
            commonScriptSource === "library"
                ? !commonScriptID
                : commonScriptSource === "inline" &&
                  (!commonScriptName.trim() || !commonScriptContent.trim())
        )
            return toast.error("请配置有效的公共发布脚本")
        if (targets.some((target) => !targetScriptValid(target)))
            return toast.error("请检查每台服务器的差异策略和脚本")
        try {
            setSaving(true)
            const payload = {
                name,
                description,
                target_path: targetPath,
                common_script_source: commonScriptSource || undefined,
                common_script_id: commonScriptSource === "library" ? commonScriptID : undefined,
                common_script_name: commonScriptSource === "inline" ? commonScriptName : undefined,
                common_script_content:
                    commonScriptSource === "inline" ? commonScriptContent : undefined,
                targets,
            }
            if (template) {
                await updateDeployTemplate(template.id, payload)
            } else {
                await createDeployTemplate(payload)
            }
            toast.success("发布模板已保存")
            onOpenChange(false)
            onSaved()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "保存失败")
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[90vh] max-w-4xl overflow-auto">
                <DialogHeader>
                    <DialogTitle>{template ? "编辑发布模板" : "新建发布模板"}</DialogTitle>
                </DialogHeader>
                <div className="space-y-5">
                    <div className="grid gap-3 md:grid-cols-2">
                        <div>
                            <Label>模板名称</Label>
                            <Input value={name} onChange={(event) => setName(event.target.value)} />
                        </div>
                        <div>
                            <Label>目标路径</Label>
                            <Input
                                value={targetPath}
                                onChange={(event) => setTargetPath(event.target.value)}
                                placeholder="/opt/apps/order"
                            />
                        </div>
                    </div>
                    <div>
                        <Label>备注</Label>
                        <Input
                            value={description}
                            onChange={(event) => setDescription(event.target.value)}
                        />
                    </div>
                    <section className="space-y-3 border-y py-4">
                        <div>
                            <h3 className="text-sm font-semibold">公共发布流程</h3>
                            <p className="text-xs text-muted-foreground">
                                数据库升级、JAR 和 dist 替换等所有服务器共用的动作只维护一份。
                            </p>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                            <div>
                                <Label>公共脚本</Label>
                                <select
                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                    value={commonScriptSource}
                                    onChange={(event) =>
                                        changeCommonSource(
                                            event.target.value as DeployScriptSource | "",
                                        )
                                    }
                                >
                                    <option value="">不使用公共脚本</option>
                                    <option value="library">从脚本库选择</option>
                                    <option value="inline">直接编写</option>
                                </select>
                            </div>
                            {commonScriptSource === "library" && (
                                <div>
                                    <Label>选择通用脚本</Label>
                                    <select
                                        className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                        value={commonScriptID || ""}
                                        onChange={(event) =>
                                            setCommonScriptID(Number(event.target.value))
                                        }
                                    >
                                        <option value="">请选择</option>
                                        {commonScripts.map((script) => (
                                            <option key={script.id} value={script.id}>
                                                {script.name}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                            {commonScriptSource === "inline" && (
                                <div>
                                    <Label>脚本名称</Label>
                                    <Input
                                        value={commonScriptName}
                                        onChange={(event) =>
                                            setCommonScriptName(event.target.value)
                                        }
                                    />
                                </div>
                            )}
                        </div>
                        {commonScriptSource === "inline" && (
                            <div>
                                <Label>公共 Shell 脚本</Label>
                                <Textarea
                                    className="min-h-48 font-mono"
                                    value={commonScriptContent}
                                    onChange={(event) => setCommonScriptContent(event.target.value)}
                                    placeholder={
                                        "set -e\n# 更新数据库\n# 替换 JAR\n# 替换前端 dist"
                                    }
                                />
                            </div>
                        )}
                    </section>
                    <DeployTargetMapping
                        servers={servers}
                        scripts={scripts}
                        value={targets}
                        onChange={setTargets}
                        hasCommonScript={hasCommonScript}
                    />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        取消
                    </Button>
                    <Button disabled={saving} onClick={save}>
                        {saving ? "保存中…" : "保存模板"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
