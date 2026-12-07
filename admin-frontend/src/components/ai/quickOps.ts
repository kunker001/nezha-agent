export interface QuickOpsCommand {
    slug: string
    labelKey: string
    descKey: string
    prompt: string
}

/**
 * Built-in AI Ops slash commands (inspired by Netcatty's quickMessages & SlashCommandPicker).
 */
export const QUICK_OPS_COMMANDS: QuickOpsCommand[] = [
    {
        slug: "status",
        labelKey: "AIQuickStatus",
        descKey: "AIQuickStatusDesc",
        prompt: "检查当前服务器的系统健康状态：uptime、负载、CPU、内存和关键服务运行情况，给出简明结论。",
    },
    {
        slug: "disk",
        labelKey: "AIQuickDisk",
        descKey: "AIQuickDiskDesc",
        prompt: "排查当前服务器的磁盘空间与 inode 使用率（df -h、df -i），定位占用最大的目录或大文件，并给出清理建议。",
    },
    {
        slug: "logs",
        labelKey: "AIQuickLogs",
        descKey: "AIQuickLogsDesc",
        prompt: "查看当前服务器最近的系统和关键服务错误日志（journalctl / /var/log），汇总异常原因与修复建议。",
    },
    {
        slug: "ports",
        labelKey: "AIQuickPorts",
        descKey: "AIQuickPortsDesc",
        prompt: "列出当前服务器正在监听的 TCP/UDP 端口及对应进程，检查是否存在异常监听或端口冲突。",
    },
    {
        slug: "docker",
        labelKey: "AIQuickDocker",
        descKey: "AIQuickDockerDesc",
        prompt: "检查当前服务器的 Docker 容器状态、资源占用及最近异常退出的容器日志。",
    },
    {
        slug: "network",
        labelKey: "AIQuickNetwork",
        descKey: "AIQuickNetworkDesc",
        prompt: "诊断当前服务器的网络配置、路由、DNS 解析与外部连通性，指出潜在瓶颈或配置问题。",
    },
]

export function filterQuickOpsCommands(input: string): QuickOpsCommand[] {
    if (!input.startsWith("/")) return []
    const query = input.slice(1).trim().toLowerCase()
    if (!query) return QUICK_OPS_COMMANDS
    return QUICK_OPS_COMMANDS.filter((cmd) => cmd.slug.startsWith(query))
}

export interface ExportableChatLine {
    role: "user" | "assistant" | "tool"
    content: string
    reasoning?: string
    toolName?: string
}

export function buildConversationMarkdown(
    title: string,
    lines: ExportableChatLine[],
): string {
    const out: string[] = [`# ${title || "Nezha AI Ops"}`, ""]
    for (const line of lines) {
        if (line.role === "user") {
            out.push("## User", "", line.content, "")
        } else if (line.role === "assistant") {
            out.push("## Assistant", "")
            if (line.reasoning) {
                out.push("<details>", "<summary>Reasoning</summary>", "", line.reasoning, "", "</details>", "")
            }
            out.push(line.content, "")
        } else {
            out.push(`### Tool: ${line.toolName || "tool"}`, "", "```json", line.content, "```", "")
        }
    }
    return out.join("\n")
}
