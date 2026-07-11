import { swrFetcher } from "@/api/api"
import { SettingsTab } from "@/components/settings-tab"
import { Badge } from "@/components/ui/badge"
import {
    Pagination,
    PaginationContent,
    PaginationEllipsis,
    PaginationItem,
    PaginationLink,
    PaginationNext,
    PaginationPrevious,
} from "@/components/ui/pagination"
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table"
import { useAuth } from "@/hooks/useAuth"
import { ModelServerConnectivityLog, ModelServerConnectivityLogApi } from "@/types"
import { ColumnDef, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import { useEffect, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import useSWR from "swr"

export default function ConnectivityLogPage() {
    const { t } = useTranslation()
    const { profile } = useAuth()
    const [searchParams, setSearchParams] = useSearchParams()
    const page = Number(searchParams.get("page")) || 1
    const pageSize = Number(searchParams.get("pageSize")) || 20

    // Calculate offset
    const offset = (page - 1) * pageSize

    const { data, error, isLoading } = useSWR<ModelServerConnectivityLogApi, Error>(
        `/api/v1/connectivity-log?offset=${offset}&limit=${pageSize}`,
        swrFetcher,
    )

    const isAdmin = profile?.role === 0

    useEffect(() => {
        if (error)
            toast(t("Error"), {
                description: t(`Error fetching resource: ${error.message}.`),
            })
    }, [error, t])

    const columns: ColumnDef<ModelServerConnectivityLog>[] = [
        {
            header: "ID",
            accessorKey: "id",
        },
        {
            header: t("Server"),
            accessorKey: "server_name",
        },
        {
            header: t("ServerID"),
            accessorKey: "server_id",
        },
        {
            header: t("Event"),
            accessorKey: "event",
            cell: ({ row }) => {
                const s = row.original
                if (s.event === 1) {
                    return <Badge className="bg-green-600 hover:bg-green-700 text-white border-transparent">{t("EventOnline")}</Badge>
                }
                return <Badge variant="destructive">{t("EventOffline")}</Badge>
            },
        },
        {
            header: t("CreatedAt"),
            accessorKey: "created_at",
            cell: ({ row }) => {
                const s = row.original
                const date = new Date(s.created_at)
                return <span>{date.toLocaleString()}</span>
            },
        },
    ]

    const dataCache = useMemo(() => {
        return data?.value ?? []
    }, [data])

    const table = useReactTable<ModelServerConnectivityLog>({
        data: dataCache,
        columns,
        getCoreRowModel: getCoreRowModel(),
    })

    const renderPagination = () => {
        if (!data?.pagination) return null

        const { total } = data.pagination
        const totalPages = Math.ceil(total / pageSize)

        const handlePageChange = (newPage: number) => {
            if (newPage < 1 || newPage > totalPages) return
            setSearchParams({ page: newPage.toString(), pageSize: pageSize.toString() })
        }

        const getPageNumbers = () => {
            const pages: number[] = []
            const maxVisiblePages = 5

            if (totalPages <= maxVisiblePages) {
                return Array.from({ length: totalPages }, (_, i) => i + 1)
            }

            pages.push(1)

            let startPage = Math.max(2, page - 1)
            let endPage = Math.min(totalPages - 1, page + 1)

            if (page <= 3) {
                endPage = Math.min(maxVisiblePages - 1, totalPages - 1)
            } else if (page >= totalPages - 2) {
                startPage = Math.max(2, totalPages - (maxVisiblePages - 2))
            }

            if (startPage > 2) {
                pages.push(-1)
            }

            for (let i = startPage; i <= endPage; i++) {
                pages.push(i)
            }

            if (endPage < totalPages - 1) {
                pages.push(-1)
            }

            if (totalPages > 1) {
                pages.push(totalPages)
            }

            return pages
        }

        return (
            <div className="flex items-center justify-between px-2 py-4">
                <div className="text-sm text-muted-foreground">
                    {t("Total")}: {total}
                </div>
                <Pagination>
                    <PaginationContent>
                        <PaginationItem>
                            <PaginationPrevious
                                onClick={() => handlePageChange(page - 1)}
                                className={
                                    page <= 1 ? "pointer-events-none opacity-50" : "cursor-pointer"
                                }
                            />
                        </PaginationItem>

                        {getPageNumbers().map((pageNum, idx) =>
                            pageNum === -1 ? (
                                <PaginationItem key={`ellipsis-${idx}`}>
                                    <PaginationEllipsis />
                                </PaginationItem>
                            ) : (
                                <PaginationItem key={pageNum}>
                                    <PaginationLink
                                        onClick={() => handlePageChange(pageNum)}
                                        isActive={pageNum === page}
                                    >
                                        {pageNum}
                                    </PaginationLink>
                                </PaginationItem>
                            ),
                        )}

                        <PaginationItem>
                            <PaginationNext
                                onClick={() => handlePageChange(page + 1)}
                                className={
                                    page >= totalPages
                                        ? "pointer-events-none opacity-50"
                                        : "cursor-pointer"
                                }
                            />
                        </PaginationItem>
                    </PaginationContent>
                </Pagination>
            </div>
        )
    }

    if (!isAdmin) {
        return null
    }

    return (
        <div className="px-3">
            <SettingsTab className="mt-6 w-full" />
            <div className="flex mt-4 mb-4"></div>
            <Table>
                <TableHeader>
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
                            <TableRow key={row.id}>
                                {row.getVisibleCells().map((cell) => (
                                    <TableCell key={cell.id} className="text-xsm">
                                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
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
            {renderPagination()}
        </div>
    )
}
