import { createDeployRelease } from "@/api/deploy"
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
import { useMainStore } from "@/hooks/useMainStore"
import {
    DeployReleaseMetadata,
    DeployScript,
    DeployTargetScriptInput,
    DeployTemplate,
    ModelServer,
} from "@/types"
import { useEffect, useState } from "react"
import { toast } from "sonner"

interface Props {
    open: boolean
    onOpenChange: (open: boolean) => void
    templates: DeployTemplate[]
    servers: ModelServer[]
    scripts: DeployScript[]
    onCreated: () => void
}

export function DeployReleaseDialog({
    open,
    onOpenChange,
    templates,
    servers,
    scripts,
    onCreated,
}: Props) {
    const isAdmin = useMainStore((store) => store.profile?.role === 0)
    const [step, setStep] = useState(1)
    const [templateID, setTemplateID] = useState(0)
    const [name, setName] = useState("")
    const [targetPath, setTargetPath] = useState("")
    const [targets, setTargets] = useState<DeployTargetScriptInput[]>([])
    const [sourceType, setSourceType] = useState<"upload" | "local_path">("upload")
    const [file, setFile] = useState<File>()
    const [localPath, setLocalPath] = useState("")
    const [timeout, setTimeoutValue] = useState(300)
    const [saving, setSaving] = useState(false)
    const [progress, setProgress] = useState(0)
    /* eslint-disable react-hooks/set-state-in-effect -- reset wizard state when the dialog closes. */
    useEffect(() => {
        if (!open) {
            setStep(1)
            setProgress(0)
        }
    }, [open])
    /* eslint-enable react-hooks/set-state-in-effect */

    const chooseTemplate = (id: number) => {
        setTemplateID(id)
        const template = templates.find((item) => item.id === id)
        if (!template) return
        setName(`${template.name} 发布`)
        setTargetPath(template.target_path)
        setTargets(
            template.targets.map((target) => ({
                server_id: target.server_id,
                script_source: target.script_source,
                script_id: target.script_id,
                script_name: target.script_name,
                script_content: target.script_content,
                script_mode: target.script_mode || "replace",
            })),
        )
    }
    const selectedTemplate = templates.find((item) => item.id === templateID)
    const hasCommonScript = !!selectedTemplate?.common_script_content
    const mappingValid =
        targets.length > 0 &&
        targets.every((target) => {
            const mode = target.script_mode || "replace"
            if (mode === "common") return hasCommonScript
            if ((mode === "prepend" || mode === "append") && !hasCommonScript) return false
            return target.script_source === "library"
                ? !!target.script_id
                : !!target.script_name?.trim() && !!target.script_content?.trim()
        })
    const next = () => {
        if (step === 1 && (!templateID || !name.trim() || !targetPath.trim()))
            return toast.error("请选择模板并填写发布名称和目标路径")
        if (step === 2 && !mappingValid) return toast.error("每台服务器都必须指定有效脚本")
        if (step === 3 && (sourceType === "upload" ? !file : !localPath.trim()))
            return toast.error("请选择发布文件")
        setStep((value) => Math.min(4, value + 1))
    }
    const submit = async () => {
        const metadata: DeployReleaseMetadata = {
            name,
            template_id: templateID,
            targets,
            source_type: sourceType,
            local_path: sourceType === "local_path" ? localPath : undefined,
            target_path: targetPath,
            server_ids: targets.map((target) => target.server_id),
            script_source: "inline",
            timeout_seconds: timeout,
        }
        try {
            setSaving(true)
            await createDeployRelease(
                metadata,
                sourceType === "upload" ? file : undefined,
                setProgress,
            )
            toast.success("发布单已创建")
            onOpenChange(false)
            onCreated()
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "创建失败")
        } finally {
            setSaving(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[90vh] max-w-4xl overflow-auto">
                <DialogHeader>
                    <DialogTitle>基于模板新建发布 · 第 {step}/4 步</DialogTitle>
                </DialogHeader>
                <div className="min-h-80 space-y-4">
                    {step === 1 && (
                        <>
                            <div>
                                <Label>发布模板</Label>
                                <select
                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                    value={templateID}
                                    onChange={(event) => chooseTemplate(Number(event.target.value))}
                                >
                                    <option value={0}>请选择模板</option>
                                    {templates.map((template) => (
                                        <option key={template.id} value={template.id}>
                                            {template.name}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="grid gap-3 md:grid-cols-2">
                                <div>
                                    <Label>发布名称</Label>
                                    <Input
                                        value={name}
                                        onChange={(event) => setName(event.target.value)}
                                    />
                                </div>
                                <div>
                                    <Label>目标路径</Label>
                                    <Input
                                        value={targetPath}
                                        onChange={(event) => setTargetPath(event.target.value)}
                                    />
                                </div>
                            </div>
                            <div>
                                <Label>脚本超时（秒）</Label>
                                <Input
                                    type="number"
                                    min={1}
                                    max={3600}
                                    value={timeout}
                                    onChange={(event) =>
                                        setTimeoutValue(Number(event.target.value))
                                    }
                                />
                            </div>
                        </>
                    )}
                    {step === 2 && (
                        <DeployTargetMapping
                            servers={servers}
                            scripts={scripts}
                            value={targets}
                            onChange={setTargets}
                            hasCommonScript={hasCommonScript}
                        />
                    )}
                    {step === 3 && (
                        <>
                            <div>
                                <Label>文件来源</Label>
                                <select
                                    className="mt-1 h-10 w-full rounded-md border bg-background px-3"
                                    value={sourceType}
                                    onChange={(event) =>
                                        setSourceType(event.target.value as "upload" | "local_path")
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
                                        onChange={(event) => setFile(event.target.files?.[0])}
                                    />
                                </div>
                            ) : (
                                <div>
                                    <Label>本地文件或目录</Label>
                                    <Input
                                        value={localPath}
                                        onChange={(event) => setLocalPath(event.target.value)}
                                    />
                                </div>
                            )}
                        </>
                    )}
                    {step === 4 && (
                        <div className="space-y-3 rounded-md border p-4 text-sm">
                            <p>
                                <b>模板：</b>
                                {templates.find((item) => item.id === templateID)?.name}
                            </p>
                            <p>
                                <b>发布：</b>
                                {name}
                            </p>
                            <p>
                                <b>目标：</b>
                                {targetPath}
                            </p>
                            <p>
                                <b>文件：</b>
                                {sourceType === "upload" ? file?.name : localPath}
                            </p>
                            <div>
                                <b>逐服务器执行计划：</b>
                                <ul className="mt-2 space-y-1">
                                    {targets.map((target) => (
                                        <li key={target.server_id}>
                                            {servers.find(
                                                (server) => server.id === target.server_id,
                                            )?.name || target.server_id}{" "}
                                            →{" "}
                                            {target.script_mode === "common"
                                                ? "仅公共流程"
                                                : target.script_mode === "prepend"
                                                    ? `差异前置：${
                                                        target.script_source === "library"
                                                            ? scripts.find(
                                                                (script) =>
                                                                    script.id ===
                                                                      target.script_id,
                                                            )?.name
                                                            : target.script_name
                                                    }`
                                                    : target.script_mode === "append"
                                                        ? `差异后置：${
                                                            target.script_source === "library"
                                                                ? scripts.find(
                                                                    (script) =>
                                                                        script.id ===
                                                                        target.script_id,
                                                                )?.name
                                                                : target.script_name
                                                        }`
                                                        : `完全替换：${
                                                            target.script_source === "library"
                                                                ? scripts.find(
                                                                    (script) =>
                                                                        script.id ===
                                                                        target.script_id,
                                                                )?.name
                                                                : target.script_name
                                                        }`}
                                        </li>
                                    ))}
                                </ul>
                            </div>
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
                        <Button disabled={saving} onClick={submit}>
                            {saving ? `上传并保存 ${progress}%` : "保存发布单"}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
