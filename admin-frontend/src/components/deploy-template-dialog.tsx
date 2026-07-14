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
import { DeployScript, DeployTargetScriptInput, DeployTemplate, ModelServer } from "@/types"
import { useEffect, useState } from "react"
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
    const [targets, setTargets] = useState<DeployTargetScriptInput[]>([])
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        if (!open) return
        setName(template?.name || "")
        setDescription(template?.description || "")
        setTargetPath(template?.target_path || "")
        setTargets(
            (template?.targets || []).map((target) => ({
                server_id: target.server_id,
                script_source: target.script_source,
                script_id: target.script_id,
                script_name: target.script_name,
                script_content: target.script_content,
            })),
        )
    }, [open, template])

    const save = async () => {
        if (!name.trim() || !targetPath.trim() || targets.length === 0)
            return toast.error("请填写模板名称、目标路径并配置服务器脚本")
        if (
            targets.some((target) =>
                target.script_source === "library"
                    ? !target.script_id
                    : !target.script_name?.trim() || !target.script_content?.trim(),
            )
        )
            return toast.error("每台服务器都必须指定有效脚本")
        try {
            setSaving(true)
            const payload = { name, description, target_path: targetPath, targets }
            template
                ? await updateDeployTemplate(template.id, payload)
                : await createDeployTemplate(payload)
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
                <div className="space-y-4">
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
                    <DeployTargetMapping
                        servers={servers}
                        scripts={scripts}
                        value={targets}
                        onChange={setTargets}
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
