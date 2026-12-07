import { Badge } from "@astryxdesign/core/Badge"
import { Card } from "@astryxdesign/core/Card"
import { Heading } from "@astryxdesign/core/Heading"
import { swrFetcher } from "@/api/api"
import { deleteServer, forceUpdateServer } from "@/api/server"
import { ActionButtonGroup } from "@/components/action-button-group"
import { BatchMoveServerIcon } from "@/components/batch-move-server-icon"
import { HeaderButtonGroup } from "@/components/header-button-group"
import { InstallCommandsMenu } from "@/components/install-commands"
import { ServerCard } from "@/components/server"
import { ServerConfigCard } from "@/components/server-config"
import { ServerConfigCardBatch } from "@/components/server-config-batch"
import { ServerPortForwardDialog } from "@/components/server-port-forward-dialog"
import { AIOpsTerminalButton, TerminalButton } from "@/components/terminal-buttons"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { IconButton } from "@/components/xui/icon-button"
import { useServer } from "@/hooks/useServer"
import { isServerOnline, sortServersOnlineFirst } from "@/lib/server-status"
import { joinIP } from "@/lib/utils"
import { ModelPortForward, ModelServerTaskResponse, ModelServer as Server } from "@/types"
import { ColumnDef, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import copy from "copy-to-clipboard"
import { ArrowLeftRight, Copy, Cpu, HardDrive, Radar, Search, StickyNote, X } from "lucide-react"
import { DateTime } from "luxon"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

function formatServerTime(value?: string) {
    if (!value) return "-"
    const dt = DateTime.fromISO(value)
    if (!dt.isValid || dt.year <= 1970) return "-"
    return dt.toFormat("yyyy-MM-dd HH:mm:ss")
}

export default function ServerPage() {
    const { t } = useTranslation()
    const { data, mutate, error, isLoading } = useSWR<Server[]>("/api/v1/server", swrFetcher, {
        revalidateOnFocus: false,
        revalidateOnReconnect: false,
        refreshInterval: 30_000,
    })
    const { data: portForwards, mutate: mutatePortForwards } = useSWR<ModelPortForward[]>(
        "/api/v1/port-forward",
        swrFetcher,
        { revalidateOnFocus: false },
    )
    const { serverGroups } = useServer()
    const [portForwardServerId, setPortForwardServerId] = useState<number | null>(null)
    const [searchQuery, setSearchQuery] = useState("")
    const [statusFilter, setStatusFilter] = useState<"all" | "online" | "offline">("all")

    const portForwardMap = useMemo(() => {
        const map = new Map<number, ModelPortForward[]>()
        for (const pf of portForwards ?? []) {
            const list = map.get(pf.server_id)
            if (list) list.push(pf)
            else map.set(pf.server_id, [pf])
        }
        return map
    }, [portForwards])

    useEffect(() => {
        if (error)
            toast(t("Error"), {
                description: t("Results.ErrorFetchingResource", { error: error.message }),
            })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [error])

    const columns: ColumnDef<Server>[] = [
        {
            id: "select",
            header: ({ table }) => (
                <Checkbox
                    checked={
                        table.getIsAllPageRowsSelected() ||
                        (table.getIsSomePageRowsSelected() && "indeterminate")
                    }
                    onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                    aria-label="Select all"
                />
            ),
            cell: ({ row }) => (
                <Checkbox
                    checked={row.getIsSelected()}
                    onCheckedChange={(value) => row.toggleSelected(!!value)}
                    aria-label="Select row"
                />
            ),
            enableSorting: false,
            enableHiding: false,
        },
        {
            header: "ID",
            accessorKey: "id",
            accessorFn: (row) => `${row.id}(${row.display_index})`,
        },
        {
            header: t("Name"),
            accessorKey: "name",
            accessorFn: (row) => row.name,
            cell: ({ row }) => {
                const s = row.original
                return <div className="max-w-24 whitespace-normal break-words">{s.name}</div>
            },
        },
        {
            id: "status",
            header: t("Status"),
            accessorFn: (row) => isServerOnline(row),
            cell: ({ row }) => {
                const online = isServerOnline(row.original)
                return (
                    <span
                        className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${
                            online ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"
                        }`}
                    >
                        <span
                            className={`h-2 w-2 rounded-full ${
                                online ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-600"
                            }`}
                            aria-hidden="true"
                        />
                        {online ? t("EventOnline") : t("Offline")}
                    </span>
                )
            },
        },
        {
            header: t("Group"),
            accessorKey: "groups",
            accessorFn: (row) => {
                return (
                    serverGroups
                        ?.filter((sg) => sg.servers?.includes(row.id))
                        .map((sg) => sg.group.id) || []
                )
            },
        },
        {
            id: "owner",
            header: t("Owner"),
            // Backend Server.MarshalJSON always emits owner.id; username is
            // omitted for uid=0 (legacy global agent secret) and for users
            // that no longer exist. Render uid=0 as "Global Agent" and a
            // missing username as "Unknown user (#id)" so deleted-user rows
            // stay debuggable instead of silently appearing ownerless.
            accessorFn: (row) => {
                if (!row.owner) return ""
                if (row.owner.id === 0) return t("GlobalAgent")
                return row.owner.username || t("UnknownUser", { id: row.owner.id })
            },
            cell: ({ row }) => {
                const owner = row.original.owner
                if (!owner) {
                    return <span className="text-muted-foreground">-</span>
                }
                if (owner.id === 0) {
                    return <span>{t("GlobalAgent")}</span>
                }
                const label = owner.username || t("UnknownUser", { id: owner.id })
                return (
                    <div
                        className="max-w-32 whitespace-normal break-words"
                        title={`uid=${owner.id}`}
                    >
                        {label}
                    </div>
                )
            },
        },
        {
            id: "ip",
            header: "IP",
            cell: ({ row }) => {
                const s = row.original
                return (
                    <div className="max-w-24 whitespace-normal break-words">
                        {joinIP(s.geoip?.ip)}
                    </div>
                )
            },
        },
        {
            header: t("Version"),
            accessorKey: "host.version",
            accessorFn: (row) => row.host.version || t("Unknown"),
        },
        {
            id: "created_at",
            header: t("CreatedAt"),
            accessorKey: "created_at",
            cell: ({ row }) => (
                <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {formatServerTime(row.original.created_at)}
                </span>
            ),
        },
        {
            id: "last_active",
            header: t("LastActive"),
            accessorKey: "last_active",
            cell: ({ row }) => (
                <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                    {formatServerTime(row.original.last_active)}
                </span>
            ),
        },
        {
            id: "port_forward",
            header: t("PortForward"),
            cell: ({ row }) => {
                const s = row.original
                const rules = portForwardMap.get(s.id) ?? []
                const enabledCount = rules.filter((r) => r.enabled).length
                return (
                    <button
                        type="button"
                        onClick={() => setPortForwardServerId(s.id)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer ${
                            enabledCount > 0
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400"
                                : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
                        }`}
                        title={
                            rules.length > 0
                                ? `已开启 ${enabledCount} / 共 ${rules.length} 条端口转发，点击管理`
                                : "点击添加端口转发"
                        }
                    >
                        <ArrowLeftRight className="h-3 w-3" />
                        <span className="font-mono">
                            {enabledCount > 0
                                ? enabledCount
                                : rules.length > 0
                                  ? `0/${rules.length}`
                                  : "0"}
                        </span>
                    </button>
                )
            },
        },
        {
            id: "actions",
            header: t("Actions"),
            cell: ({ row }) => {
                const s = row.original
                const copyNote = (label: string, text?: string) => {
                    if (!text) {
                        toast.warning(t("EmptyNote"))
                        return
                    }
                    copy(text)
                    toast.success(`${t("Note")} (${label})`, { description: text })
                }
                return (
                    <ActionButtonGroup
                        className="flex gap-2"
                        delete={{ fn: deleteServer, id: s.id, mutate: mutate }}
                    >
                        <>
                            <ServerCard mutate={mutate} data={s} />
                            <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                    <IconButton
                                        icon="more"
                                        variant="outline"
                                        aria-label="More actions"
                                    />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    <DropdownMenuItem asChild>
                                        <TerminalButton id={s.id} menuItem />
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                        <AIOpsTerminalButton id={s.id} menuItem />
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                        <Link to={`/dashboard/capture?serverId=${s.id}`}>
                                            <Radar className="h-4 w-4" />
                                            {t("PacketCapture")}
                                        </Link>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                        <Link to={`/dashboard/resource-monitor?serverId=${s.id}`}>
                                            <Cpu className="h-4 w-4" />
                                            {t("ResourceMonitor")}
                                        </Link>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                        <Link to={`/dashboard/disk-analysis?serverId=${s.id}`}>
                                            <HardDrive className="h-4 w-4" />
                                            {t("DiskAnalysis")}
                                        </Link>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                        <ServerConfigCard sid={s.id} variant="ghost" menuItem />
                                    </DropdownMenuItem>
                                    <DropdownMenuItem asChild>
                                        <InstallCommandsMenu uuid={s.uuid} menuItem />
                                    </DropdownMenuItem>
                                    <DropdownMenuSub>
                                        <DropdownMenuSubTrigger>
                                            <StickyNote className="h-4 w-4" />
                                            {t("Note")}
                                        </DropdownMenuSubTrigger>
                                        <DropdownMenuSubContent>
                                            <DropdownMenuItem
                                                onClick={() => copyNote(t("Private"), s.note)}
                                            >
                                                {t("Private")}
                                            </DropdownMenuItem>
                                            <DropdownMenuItem
                                                onClick={() => copyNote(t("Public"), s.public_note)}
                                            >
                                                {t("Public")}
                                            </DropdownMenuItem>
                                        </DropdownMenuSubContent>
                                    </DropdownMenuSub>
                                    <DropdownMenuItem
                                        onClick={() => {
                                            copy(s.uuid)
                                            toast.success("UUID", { description: s.uuid })
                                        }}
                                    >
                                        <Copy className="h-4 w-4" />
                                        UUID
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </>
                    </ActionButtonGroup>
                )
            },
        },
    ]

    const dataCache = useMemo(() => {
        return sortServersOnlineFirst(data ?? [])
    }, [data])

    const onlineCount = useMemo(
        () => dataCache.filter((s) => isServerOnline(s)).length,
        [dataCache],
    )
    const offlineCount = dataCache.length - onlineCount

    const filteredData = useMemo(() => {
        const q = searchQuery.trim().toLowerCase()
        return dataCache.filter((s) => {
            if (statusFilter === "online" && !isServerOnline(s)) return false
            if (statusFilter === "offline" && isServerOnline(s)) return false
            if (!q) return true
            const ip = (joinIP(s.geoip?.ip) || "").toLowerCase()
            const groupNames = (serverGroups ?? [])
                .filter((sg) => sg.servers?.includes(s.id))
                .map((sg) => (sg.group?.name || "").toLowerCase())
            return (
                String(s.id).includes(q) ||
                (s.name || "").toLowerCase().includes(q) ||
                ip.includes(q) ||
                (s.uuid || "").toLowerCase().includes(q) ||
                (s.owner?.username || "").toLowerCase().includes(q) ||
                (s.host?.version || "").toLowerCase().includes(q) ||
                (s.note || "").toLowerCase().includes(q) ||
                (s.public_note || "").toLowerCase().includes(q) ||
                groupNames.some((g) => g.includes(q))
            )
        })
    }, [dataCache, searchQuery, statusFilter, serverGroups])

    const table = useReactTable({
        data: filteredData,
        columns,
        getCoreRowModel: getCoreRowModel(),
    })

    const selectedRows = table.getSelectedRowModel().rows

    return (
        <div className="w-full flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between w-full gap-3">
                <div className="flex items-center gap-2.5">
                    <Heading level={1}>{t("Server")}</Heading>
                    <Badge label={`${dataCache.length}`} />
                </div>
                <HeaderButtonGroup
                    className="flex gap-2 flex-wrap shrink-0"
                    delete={{
                        fn: deleteServer,
                        id: selectedRows.map((r) => r.original.id),
                        mutate: mutate,
                    }}
                >
                    <IconButton
                        icon="update"
                        onClick={async () => {
                            const id = selectedRows.map((r) => r.original.id)
                            if (id.length < 1) {
                                toast(t("Error"), {
                                    description: t("Results.SelectAtLeastOneServer"),
                                })
                                return
                            }

                            try {
                                const resp: ModelServerTaskResponse = await forceUpdateServer(id)
                                toast(t("Done"), {
                                    description:
                                        t("Results.ForceUpdate") +
                                        (resp.success?.length
                                            ? t(`Success`) + ` [${resp.success.join(",")}]`
                                            : "") +
                                        (resp.failure?.length
                                            ? t(`Failure`) + ` [${resp.failure.join(",")}]`
                                            : "") +
                                        (resp.offline?.length
                                            ? t(`Offline`) + ` [${resp.offline.join(",")}]`
                                            : ""),
                                })
                            } catch (e) {
                                console.error(e)
                                toast(t("Error"), {
                                    description: t("Results.UnExpectedError"),
                                })
                                return
                            }
                        }}
                    />
                    <BatchMoveServerIcon serverIds={selectedRows.map((r) => r.original.id)} />
                    <ServerConfigCardBatch
                        sid={selectedRows.map((r) => r.original.id)}
                        className="shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] bg-yellow-600 text-white hover:bg-yellow-500 dark:hover:bg-yellow-700 rounded-lg"
                    />
                    <InstallCommandsMenu className="shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] bg-blue-700 text-white hover:bg-blue-600 dark:hover:bg-blue-800 rounded-lg" />
                </HeaderButtonGroup>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Card padding={4}>
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-muted-foreground">{t("Server")}</span>
                        <Badge label="Total" />
                    </div>
                    <div className="mt-2 text-2xl font-semibold tabular-nums">{dataCache.length}</div>
                </Card>
                <Card padding={4}>
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-muted-foreground">
                            {t("EventOnline")}
                        </span>
                        <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                    </div>
                    <div className="mt-2 text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {onlineCount}
                    </div>
                </Card>
                <Card padding={4}>
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-muted-foreground">{t("Offline")}</span>
                        <span className="inline-flex h-2 w-2 rounded-full bg-zinc-400 dark:bg-zinc-600" />
                    </div>
                    <div className="mt-2 text-2xl font-semibold tabular-nums text-muted-foreground">
                        {offlineCount}
                    </div>
                </Card>
            </div>

            <Card padding={0}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5">
                    <div className="relative w-full sm:w-80">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                            className="h-8 pl-8 pr-8 text-xs"
                            placeholder="搜索名称 / IP / ID / UUID / 分组 / 备注..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery("")}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                                aria-label="Clear search"
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        )}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs">
                        {(
                            [
                                { key: "all", label: `全部 (${dataCache.length})` },
                                { key: "online", label: `${t("EventOnline")} (${onlineCount})` },
                                { key: "offline", label: `${t("Offline")} (${offlineCount})` },
                            ] as const
                        ).map((item) => (
                            <button
                                key={item.key}
                                type="button"
                                onClick={() => setStatusFilter(item.key)}
                                className={`rounded-md border px-2.5 py-1 transition-colors cursor-pointer ${
                                    statusFilter === item.key
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-border bg-background text-muted-foreground hover:bg-muted"
                                }`}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="overflow-x-auto">
                <Table className="min-w-[960px]">
                    <TableHeader className="sticky top-0 bg-background z-10">
                        {table.getHeaderGroups().map((headerGroup) => (
                            <TableRow key={headerGroup.id}>
                                {headerGroup.headers.map((header) => {
                                    return (
                                        <TableHead key={header.id} className="text-sm">
                                            {header.isPlaceholder
                                                ? null
                                                : flexRender(
                                                    header.column.columnDef.header,
                                                    header.getContext(),
                                                )}
                                        </TableHead>
                                    )
                                })}
                            </TableRow>
                        ))}
                    </TableHeader>
                    <TableBody>
                        {isLoading ? (
                            <TableRow>
                                <TableCell colSpan={columns.length} className="h-24 text-center">
                                    {t("Loading")}...
                                </TableCell>
                            </TableRow>
                        ) : table.getRowModel().rows?.length ? (
                            table.getRowModel().rows.map((row) => (
                                <TableRow
                                    key={row.id}
                                    data-state={row.getIsSelected() && "selected"}
                                >
                                    {row.getVisibleCells().map((cell) => (
                                        <TableCell key={cell.id} className="text-xsm">
                                            {flexRender(
                                                cell.column.columnDef.cell,
                                                cell.getContext(),
                                            )}
                                        </TableCell>
                                    ))}
                                </TableRow>
                            ))
                        ) : (
                            <TableRow>
                                <TableCell colSpan={columns.length} className="h-24 text-center">
                                    {t("NoResults")}
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
                </div>
            </Card>

            <ServerPortForwardDialog
                server={
                    portForwardServerId !== null
                        ? (dataCache.find((s) => s.id === portForwardServerId) ?? null)
                        : null
                }
                rules={
                    portForwardServerId !== null
                        ? (portForwardMap.get(portForwardServerId) ?? [])
                        : []
                }
                open={portForwardServerId !== null}
                onOpenChange={(open) => {
                    if (!open) setPortForwardServerId(null)
                }}
                onMutate={mutatePortForwards}
            />
        </div>
    )
}
