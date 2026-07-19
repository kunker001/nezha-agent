import { copyDeployTemplate, deleteDeployTemplates } from "@/api/deploy"
import { DeployTemplateDialog } from "@/components/deploy-template-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DeployScript, DeployScriptMode, DeployTemplate, ModelServer } from "@/types"
import { Copy, Plus, Trash2 } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

const scriptModeText: Record<DeployScriptMode, string> = {
    common: "仅公共流程",
    prepend: "差异前置",
    append: "差异后置",
    replace: "完全替换",
}
interface Props {
    templates: DeployTemplate[]
    servers: ModelServer[]
    scripts: DeployScript[]
    onChanged: () => void
}

export function DeployTemplatesPanel({ templates, servers, scripts, onChanged }: Props) {
    const [open, setOpen] = useState(false)
    const [editing, setEditing] = useState<DeployTemplate>()
    const action = async (fn: () => Promise<unknown>, message: string) => {
        try {
            await fn()
            toast.success(message)
            onChanged()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "操作失败")
        }
    }
    return (
        <>
            <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>发布模板</CardTitle>
                    <Button
                        onClick={() => {
                            setEditing(undefined)
                            setOpen(true)
                        }}
                    >
                        <Plus className="mr-2 h-4 w-4" />
                        新建模板
                    </Button>
                </CardHeader>
                <CardContent>
                    <div className="grid gap-3 md:grid-cols-2">
                        {templates.map((template) => (
                            <div key={template.id} className="rounded-md border p-4">
                                <div className="flex items-start justify-between">
                                    <div>
                                        <h3 className="font-medium">{template.name}</h3>
                                        <p className="text-sm text-muted-foreground">
                                            {template.description || "无备注"}
                                        </p>
                                        <p className="mt-2 text-sm">
                                            {template.target_path} · {template.targets.length}{" "}
                                            台服务器
                                        </p>
                                    </div>
                                    <div className="flex">
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => {
                                                setEditing(template)
                                                setOpen(true)
                                            }}
                                        >
                                            编辑
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            onClick={() =>
                                                action(
                                                    () => copyDeployTemplate(template.id),
                                                    "模板已复制",
                                                )
                                            }
                                        >
                                            <Copy className="h-4 w-4" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            onClick={() =>
                                                confirm("确定删除该模板？历史发布不受影响。") &&
                                                action(
                                                    () => deleteDeployTemplates([template.id]),
                                                    "模板已删除",
                                                )
                                            }
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                </div>
                                <div className="mt-3 flex flex-wrap gap-1">
                                    {template.targets.map((target) => (
                                        <span
                                            key={target.id}
                                            className="rounded bg-muted px-2 py-1 text-xs"
                                        >
                                            {target.server_name} →{" "}
                                            {scriptModeText[target.script_mode || "replace"]}
                                            {target.script_mode !== "common" && target.script_name
                                                ? ` · ${target.script_name}`
                                                : ""}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ))}
                        {templates.length === 0 && (
                            <p className="col-span-full rounded-md border border-dashed p-10 text-center text-muted-foreground">
                                暂无发布模板
                            </p>
                        )}
                    </div>
                </CardContent>
            </Card>
            <DeployTemplateDialog
                open={open}
                onOpenChange={setOpen}
                template={editing}
                servers={servers}
                scripts={scripts}
                onSaved={onChanged}
            />
        </>
    )
}
