import { createFM } from "@/api/fm"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
    Drawer,
    DrawerContent,
    DrawerHeader,
    DrawerTitle,
    DrawerTrigger,
} from "@/components/ui/drawer"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { copyToClipboard, fm, formatPath, fmWorker as worker, sleep } from "@/lib/utils"
import {
    FMEntry,
    FMIdentifier,
    FMOpcode,
    FMWorkerData,
    FMWorkerOpcode,
    ModelCreateFMResponse,
} from "@/types"
import { ColumnDef } from "@tanstack/react-table"
import { Row, flexRender } from "@tanstack/react-table"
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Code2, File, Folder, Search, X } from "lucide-react"
import { HTMLAttributes, JSX, useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "./ui/button"
import { TableCell, TableRow } from "./ui/table"
import { Filepath } from "./xui/filepath"
import { IconButton } from "./xui/icon-button"
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
    SheetTrigger,
} from "./xui/overlayless-sheet"
import { DataTable } from "./xui/virtulized-data-table"

interface FMProps {
    wsUrl: string
}

type VirtualizedTableRowProps = HTMLAttributes<HTMLTableRowElement> & {
    "data-index"?: number | string
}

const arraysEqual = (a: Uint8Array, b: Uint8Array) => {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false
    }
    return true
}

// Extensions that cannot be opened in a text editor
const NON_EDITABLE_EXTENSIONS = new Set([
    // Video
    "mp4", "mkv", "avi", "mov", "wmv", "flv", "webm", "m4v", "3gp", "ts", "rmvb",
    // Audio
    "mp3", "wav", "flac", "aac", "ogg", "m4a", "wma",
    // Image
    "jpg", "jpeg", "png", "gif", "bmp", "webp", "svg", "ico", "tiff", "tif", "avif", "heic", "heif",
    // PDF / Office
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    // Archive / compressed
    "zip", "tar", "gz", "bz2", "xz", "7z", "rar", "zst", "lz4",
    // Binary / executables
    "exe", "dll", "so", "dylib", "bin", "iso", "img", "dmg", "apk", "deb", "rpm",
    // Fonts
    "ttf", "otf", "woff", "woff2", "eot",
])

const MAX_EDIT_SIZE = 10 * 1024 * 1024 // 10 MB

function isEditableFile(name: string): boolean {
    const dot = name.lastIndexOf(".")
    if (dot === -1) return true // no extension → treat as text
    const ext = name.slice(dot + 1).toLowerCase()
    return !NON_EDITABLE_EXTENSIONS.has(ext)
}

function prettyXML(xmlStr: string): string {
    const PADDING = "  "
    let pad = 0
    let formatted = ""
    const nodes = xmlStr.replace(/(>)\s*(<)/g, "$1\n$2").split("\n")
    for (const raw of nodes) {
        const node = raw.trim()
        if (!node) continue
        if (node.startsWith("</")) {
            pad = Math.max(0, pad - 1)
        }
        formatted += PADDING.repeat(pad) + node + "\n"
        if (
            node.startsWith("<") &&
            !node.startsWith("</") &&
            !node.startsWith("<?") &&
            !node.startsWith("<!") &&
            !node.endsWith("/>")
        ) {
            pad += 1
        }
    }
    return formatted.trim()
}

export const FMComponent: React.FC<FMProps & JSX.IntrinsicElements["div"]> = ({ wsUrl, ...props }) => {
    const { t } = useTranslation()
    const fmRef = useRef<HTMLDivElement>(null)
    const wsRef = useRef<WebSocket | null>(null)
    const tRef = useRef(t)
    tRef.current = t

    const [dOpen, setdOpen] = useState(false)
    const [uOpen, setuOpen] = useState(false)
    const [loadingFile, setLoadingFile] = useState(false)
    const [uploadProgress, setUploadProgress] = useState(0)
    const [editingFile, setEditingFile] = useState<{
        name: string
        content: string
        originalContent: string
    } | null>(null)
    const editTargetRef = useRef<string | null>(null)
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const lineNumbersRef = useRef<HTMLDivElement>(null)
    const [showSearch, setShowSearch] = useState(false)
    const [searchQuery, setSearchQuery] = useState("")
    const [replaceQuery, setReplaceQuery] = useState("")
    const matchPositionsRef = useRef<{ start: number; end: number }[]>([])
    const [matchCount, setMatchCount] = useState(0)
    const [currentMatchIdx, setCurrentMatchIdx] = useState(-1)
    const [validationMsg, setValidationMsg] = useState<{ ok: boolean; text: string } | null>(null)

    const triggerFileEdit = (filename: string) => {
        editTargetRef.current = filename
        setLoadingFile(true)
        downloadFile(filename)
    }

    const getFileLang = (name: string): "json" | "yaml" | "xml" | null => {
        const ext = name.split(".").pop()?.toLowerCase() ?? ""
        if (ext === "json") return "json"
        if (ext === "yaml" || ext === "yml") return "yaml"
        if (ext === "xml" || ext === "html" || ext === "htm") return "xml"
        return null
    }

    const selectInTextarea = (positions: { start: number; end: number }[], idx: number) => {
        const el = textareaRef.current
        if (!el || positions.length === 0 || idx < 0) return
        const m = positions[idx]
        el.focus()
        el.setSelectionRange(m.start, m.end)
        const before = el.value.substring(0, m.start)
        const linesBefore = (before.match(/\n/g) || []).length
        el.scrollTop = Math.max(0, linesBefore * 20 - el.clientHeight / 2)
    }

    const runSearch = (content: string, query: string) => {
        if (!query) {
            matchPositionsRef.current = []
            setMatchCount(0)
            setCurrentMatchIdx(-1)
            return
        }
        const positions: { start: number; end: number }[] = []
        const lower = content.toLowerCase()
        const lowerQ = query.toLowerCase()
        let idx = 0
        while ((idx = lower.indexOf(lowerQ, idx)) !== -1) {
            positions.push({ start: idx, end: idx + query.length })
            idx += query.length
        }
        matchPositionsRef.current = positions
        setMatchCount(positions.length)
        const newIdx = positions.length > 0 ? 0 : -1
        setCurrentMatchIdx(newIdx)
        if (positions.length > 0) selectInTextarea(positions, 0)
    }

    const navMatch = (dir: 1 | -1) => {
        const positions = matchPositionsRef.current
        if (positions.length === 0) return
        const next = (currentMatchIdx + dir + positions.length) % positions.length
        setCurrentMatchIdx(next)
        selectInTextarea(positions, next)
    }

    const doReplace = (currentContent: string) => {
        const positions = matchPositionsRef.current
        if (positions.length === 0 || currentMatchIdx < 0) return
        const m = positions[currentMatchIdx]
        const newContent = currentContent.substring(0, m.start) + replaceQuery + currentContent.substring(m.end)
        setEditingFile((prev) => (prev ? { ...prev, content: newContent } : null))
        setTimeout(() => runSearch(newContent, searchQuery), 0)
    }

    const doReplaceAll = (currentContent: string) => {
        if (!searchQuery) return
        const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        const newContent = currentContent.replace(new RegExp(escaped, "gi"), replaceQuery)
        setEditingFile((prev) => (prev ? { ...prev, content: newContent } : null))
        setTimeout(() => runSearch(newContent, searchQuery), 0)
    }

    const doValidate = async (content: string, name: string) => {
        const lang = getFileLang(name)
        if (!lang) {
            setValidationMsg({ ok: true, text: "No validation available for this file type" })
            return
        }
        try {
            if (lang === "json") {
                JSON.parse(content)
                setValidationMsg({ ok: true, text: "✓ Valid JSON" })
            } else if (lang === "yaml") {
                const yaml = await import("js-yaml")
                yaml.load(content)
                setValidationMsg({ ok: true, text: "✓ Valid YAML" })
            } else if (lang === "xml") {
                const parser = new DOMParser()
                const doc = parser.parseFromString(content, "text/xml")
                const err = doc.querySelector("parsererror")
                if (err) {
                    const msg = err.textContent?.trim().split("\n")[0] || "Invalid XML"
                    setValidationMsg({ ok: false, text: "✗ " + msg })
                } else {
                    setValidationMsg({ ok: true, text: "✓ Valid XML" })
                }
            }
        } catch (e: unknown) {
            setValidationMsg({ ok: false, text: "✗ " + (e instanceof Error ? e.message : "Parse error") })
        }
    }

    const doFormat = async (content: string, name: string) => {
        const lang = getFileLang(name)
        if (!lang) return
        try {
            let formatted = content
            if (lang === "json") {
                formatted = JSON.stringify(JSON.parse(content), null, 2)
                setValidationMsg({ ok: true, text: "✓ JSON formatted" })
            } else if (lang === "yaml") {
                const yaml = await import("js-yaml")
                formatted = yaml.dump(yaml.load(content) as object, { indent: 2, lineWidth: -1 })
                setValidationMsg({ ok: true, text: "✓ YAML formatted" })
            } else if (lang === "xml") {
                const parser = new DOMParser()
                const doc = parser.parseFromString(content, "text/xml")
                const err = doc.querySelector("parsererror")
                if (err) throw new Error(err.textContent?.trim().split("\n")[0] || "Invalid XML")
                formatted = prettyXML(content)
                setValidationMsg({ ok: true, text: "✓ XML formatted" })
            }
            setEditingFile((prev) => (prev ? { ...prev, content: formatted } : null))
        } catch (e: unknown) {
            setValidationMsg({ ok: false, text: "✗ " + (e instanceof Error ? e.message : "Format error") })
        }
    }

    const columns: ColumnDef<FMEntry>[] = [
        {
            id: "type",
            header: () => <span>{t("Type")}</span>,
            accessorFn: (row) => row.type,
            cell: ({ row }) => (row.original.type == 0 ? <File size={24} /> : <Folder size={24} />),
        },
        {
            header: () => <span>{t("Name")}</span>,
            id: "name",
            accessorFn: (row) => row.name,
            cell: ({ row }) => (
                <div className="max-w-48 text-sm whitespace-normal break-words">
                    {row.original.name}
                </div>
            ),
            size: 5000,
        },
        {
            header: () => <span>{t("Actions")}</span>,
            id: "actions",
            cell: ({ row }) => {
                const canEdit = row.original.type === 0 && isEditableFile(row.original.name)
                return row.original.type == 0 ? (
                    <div className="flex items-center gap-1">
                        {canEdit && (
                            <IconButton
                                variant="ghost"
                                icon="edit"
                                onClick={(e) => {
                                    e.stopPropagation()
                                    triggerFileEdit(row.original.name)
                                }}
                                title="Edit"
                            />
                        )}
                        <IconButton
                            variant="ghost"
                            icon="download"
                            onClick={(e) => {
                                e.stopPropagation()
                                if (!dOpen) setdOpen(true)
                                downloadFile(row.original.name)
                            }}
                            title="Download"
                        />
                    </div>
                ) : (
                    <div className="h-9" />
                )
            },
        },
    ]

    const tableRowComponent = (rows: Row<FMEntry>[]) =>
        function getTableRow(props: VirtualizedTableRowProps) {
            const index = Number(props["data-index"])
            const row = rows[index]

            if (!row) return null

            return (
                <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() && "selected"}
                    onClick={() => {
                        if (row.original.type === 1) {
                            setPath(formatPath(`${currentPath}/${row.original.name}`))
                        }
                    }}
                    onDoubleClick={() => {
                        if (row.original.type === 0 && isEditableFile(row.original.name)) {
                            triggerFileEdit(row.original.name)
                        }
                    }}
                    className="cursor-pointer select-none"
                    {...props}
                >
                    {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id}>
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                    ))}
                </TableRow>
            )
        }

    const [fmEntires, setFMEntries] = useState<FMEntry[]>([])

    const firstChunk = useRef(true)
    const handleReady = useRef(false)
    const currentBasename = useRef("temp")

    const waitForHandleReady = async () => {
        while (!handleReady.current) {
            await new Promise((resolve) => setTimeout(resolve, 10))
        }
    }

    useEffect(() => {
        worker.onmessage = async (event: MessageEvent<FMWorkerData>) => {
            switch (event.data.type) {
            case FMWorkerOpcode.Error: {
                console.error("Error from worker", event.data.error)
                editTargetRef.current = null
                setLoadingFile(false)
                toast(tRef.current("Error"), {
                    description: event.data.error,
                })
                break
            }
            case FMWorkerOpcode.Progress: {
                handleReady.current = true
                break
            }
            case FMWorkerOpcode.Result: {
                handleReady.current = false

                if (event.data.blob && event.data.fileName) {
                    if (event.data.fileName === editTargetRef.current) {
                        editTargetRef.current = null
                        setLoadingFile(false)
                        
                        if (event.data.blob.size > MAX_EDIT_SIZE) {
                            toast(tRef.current("Error"), {
                                description: `File is too large to edit in browser (max ${MAX_EDIT_SIZE / 1024 / 1024}MB).`,
                            })
                        } else {
                            try {
                                const text = await event.data.blob.text()
                                setEditingFile({
                                    name: event.data.fileName,
                                    content: text,
                                    originalContent: text,
                                })
                            } catch (err) {
                                console.error("read file error", err)
                                toast(tRef.current("Error"), {
                                    description: "Could not read file as text.",
                                })
                            }
                        }
                    } else {
                        const url = URL.createObjectURL(event.data.blob)
                        const anchor = document.createElement("a")
                        anchor.href = url
                        anchor.download = event.data.fileName
                        anchor.click()
                        URL.revokeObjectURL(url)
                    }
                }

                firstChunk.current = true
                if (dOpen) setdOpen(false)
                break
            }
            }
        }

        const handleBeforeUnload = () => {
            worker.postMessage({
                operation: 3,
            })
        }

        window.addEventListener("beforeunload", handleBeforeUnload)
        return () => {
            window.removeEventListener("beforeunload", handleBeforeUnload)
        }
    }, [dOpen])

    const [currentPath, setPath] = useState("")
    const currentPathRef = useRef(currentPath)
    currentPathRef.current = currentPath

    const listFile = useCallback(() => {
        const prefix = new Int8Array([FMOpcode.List])
        const pathMsg = new TextEncoder().encode(currentPathRef.current)

        const msg = new Int8Array(prefix.length + pathMsg.length)
        msg.set(prefix)
        msg.set(pathMsg, prefix.length)

        wsRef.current?.send(msg)
    }, [])

    // The WebSocket initialization must not depend on listFile or currentPath,
    // otherwise navigating directories triggers a disconnect and reconnect.
    useEffect(() => {
        const url = new URL(wsUrl, window.location.origin)
        url.protocol = url.protocol.replace("http", "ws")
        const ws = new WebSocket(url)
        wsRef.current = ws
        ws.binaryType = "arraybuffer"
        ws.onopen = () => {
            listFile()
        }
        ws.onclose = (e) => {
            console.log("WebSocket connection closed:", e)
        }
        ws.onerror = (e) => {
            console.error(e)
            toast("Websocket" + " " + tRef.current("Error"), {
                description: tRef.current("Results.UnExpectedError"),
            })
        }
        ws.onmessage = async (e: MessageEvent<ArrayBufferLike>) => {
            try {
                const identifier = new Uint8Array(e.data, 0, 4)
                if (arraysEqual(identifier, FMIdentifier.error)) {
                    const errBytes = e.data.slice(4)
                    const errMsg = new TextDecoder("utf-8").decode(errBytes)
                    // NERR is an agent-side error. Keep the original message so
                    // empty files and path errors are not disguised as a generic UI failure.
                    firstChunk.current = true
                    handleReady.current = false
                    if (errMsg === "requested file is empty" && editTargetRef.current) {
                        const emptyFileName = editTargetRef.current
                        editTargetRef.current = null
                        setLoadingFile(false)
                        setEditingFile({
                            name: emptyFileName,
                            content: "",
                            originalContent: "",
                        })
                        return
                    }
                    editTargetRef.current = null
                    setLoadingFile(false)
                    setdOpen(false)
                    setuOpen(false)
                    toast("FM" + " " + tRef.current("Error"), {
                        description: errMsg || tRef.current("Results.UnExpectedError"),
                    })
                    return
                }
                if (firstChunk.current) {
                    if (arraysEqual(identifier, FMIdentifier.file)) {
                        worker.postMessage({
                            operation: 1,
                            arrayBuffer: e.data,
                            fileName: currentBasename.current,
                        })
                        firstChunk.current = false
                    } else if (arraysEqual(identifier, FMIdentifier.fileName)) {
                        const { path, fmList } = await fm.parseFMList(e.data)
                        setPath(path)
                        setFMEntries(fmList)
                    } else if (arraysEqual(identifier, FMIdentifier.complete)) {
                        // Upload completed
                        setuOpen(false)
                        listFile()
                    } else {
                        throw new Error(tRef.current("Results.UnknownIdentifier"))
                    }
                } else {
                    await waitForHandleReady()
                    worker.postMessage({
                        operation: 2,
                        arrayBuffer: e.data,
                        fileName: currentBasename.current,
                    })
                }
            } catch (error) {
                console.error("Error processing received data:", error)
                toast("FM" + " " + tRef.current("Error"), {
                    description: tRef.current("Results.UnExpectedError"),
                })
                setdOpen(false)
                setuOpen(false)
                editTargetRef.current = null
                setLoadingFile(false)
            }
        }

        return () => {
            ws.close()
            if (wsRef.current === ws) {
                wsRef.current = null
            }
        }
    }, [listFile, wsUrl])

    useEffect(() => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            listFile()
        }
    }, [currentPath, listFile])

    const downloadFile = (basename: string) => {
        firstChunk.current = true
        handleReady.current = false
        currentBasename.current = basename
        const prefix = new Int8Array([FMOpcode.Download])
        const filePathMessage = new TextEncoder().encode(formatPath(`${currentPath}/${basename}`))

        const msg = new Int8Array(prefix.length + filePathMessage.length)
        msg.set(prefix)
        msg.set(filePathMessage, prefix.length)

        wsRef.current?.send(msg)
    }

    const uploadFile = async (file: File) => {
        const chunkSize = 1048576 // 1MB chunk
        let offset = 0
        setUploadProgress(0)

        // Send header
        const header = fm.buildUploadHeader({ path: currentPath, file: file })
        wsRef.current?.send(header)

        // Send data chunks
        while (offset < file.size) {
            const chunk = file.slice(offset, offset + chunkSize)
            const arrayBuffer = await fm.readFileAsArrayBuffer(chunk)
            if (arrayBuffer) wsRef.current?.send(arrayBuffer)
            offset += chunkSize

            const progress = Math.min(Math.round((offset / file.size) * 100), 100)
            setUploadProgress(progress)
            await sleep(10)
        }
    }

    const handleSaveFile = async () => {
        if (!editingFile) return
        try {
            setuOpen(true)
            const file = new window.File([editingFile.content], editingFile.name, {
                type: "text/plain",
            })
            await uploadFile(file)
            // Update originalContent so it stays open but disables save until edited again
            setEditingFile({
                ...editingFile,
                originalContent: editingFile.content,
            })
        } catch (e) {
            console.error("save file error", e)
            toast(t("Error"), {
                description: t("Results.UnExpectedError"),
            })
            setuOpen(false)
        }
    }

    const fileInputRef = useRef<HTMLInputElement>(null)

    const [gotoPath, setGotoPath] = useState("")
    return (
        <div ref={fmRef} {...props}>
            <div className="flex justify-center items-center gap-4">
                <AlertDialog>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <IconButton variant="ghost" icon="menu" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                            <DropdownMenuItem onClick={listFile}>{t("Refresh")}</DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={async () => {
                                    try {
                                        await copyToClipboard(formatPath(currentPath))
                                    } catch (error) {
                                        const description = error instanceof Error ? error.message : t("Results.UnExpectedError")
                                        toast("FM" + " " + t("Error"), {
                                            description,
                                        })
                                        console.error("copy error: ", error)
                                    }
                                }}
                            >
                                {t("CopyPath")}
                            </DropdownMenuItem>
                            <AlertDialogTrigger asChild>
                                <DropdownMenuItem>{t("Goto")}</DropdownMenuItem>
                            </AlertDialogTrigger>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t("Goto")}</AlertDialogTitle>
                            <AlertDialogDescription />
                        </AlertDialogHeader>
                        <Input
                            className="mb-1"
                            placeholder="Path"
                            value={gotoPath}
                            onChange={(e) => {
                                setGotoPath(e.target.value)
                            }}
                        />
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t("Close")}</AlertDialogCancel>
                            <AlertDialogAction
                                onClick={() => {
                                    setPath(gotoPath)
                                }}
                            >
                                {t("Confirm")}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
                <h1 className="text-base font-semibold">{t("FileManager")}</h1>
                <div className="ml-auto">
                    <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={async (e) => {
                            const files = e.target.files
                            if (files && files.length > 0) {
                                if (!uOpen) setuOpen(true)
                                await uploadFile(files[0])
                            }
                        }}
                    />
                    <IconButton
                        icon="upload"
                        variant="ghost"
                        onClick={() => {
                            if (fileInputRef.current) fileInputRef.current.click()
                        }}
                    />
                </div>
            </div>
            <Filepath path={currentPath} setPath={setPath} />
            <AlertDialog open={dOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t("Downloading")}...</AlertDialogTitle>
                        <AlertDialogDescription />
                    </AlertDialogHeader>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog open={uOpen}>
                <AlertDialogContent className="sm:max-w-md">
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t("Uploading")}...</AlertDialogTitle>
                        <AlertDialogDescription>
                            Please wait while the file is uploaded.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="py-4 space-y-2">
                        <div className="flex justify-between text-xs font-semibold text-muted-foreground">
                            <span>Progress</span>
                            <span>{uploadProgress}%</span>
                        </div>
                        <div className="w-full bg-secondary h-2 rounded-full overflow-hidden border border-border/40 shadow-inner">
                            <div
                                className="bg-primary h-full transition-all duration-150 ease-out"
                                style={{ width: `${uploadProgress}%` }}
                            />
                        </div>
                    </div>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog open={loadingFile}>
                <AlertDialogContent className="sm:max-w-xs">
                    <AlertDialogHeader className="items-center text-center">
                        <AlertDialogTitle>{t("Loading")}...</AlertDialogTitle>
                        <AlertDialogDescription>
                            Reading file content from server.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="flex justify-center py-4">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
                    </div>
                </AlertDialogContent>
            </AlertDialog>
            {editingFile && (
                <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 md:p-8 select-text">
                    <div className="bg-card w-full max-w-4xl rounded-xl border border-border shadow-2xl flex flex-col max-h-[92vh] overflow-hidden animate-in fade-in zoom-in duration-200">
                        {/* Header */}
                        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
                            <div className="flex flex-col">
                                <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                    Edit File
                                </h3>
                                <span className="text-sm font-bold text-foreground font-mono truncate max-w-xl">
                                    {formatPath(`${currentPath}/${editingFile.name}`)}
                                </span>
                            </div>
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setEditingFile(null)}
                                className="text-muted-foreground hover:text-foreground"
                            >
                                {t("Close")}
                            </Button>
                        </div>

                        {/* Toolbar */}
                        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-border bg-muted/20 shrink-0 flex-wrap">
                            <Button
                                variant={showSearch ? "secondary" : "ghost"}
                                size="sm"
                                className="h-7 text-xs gap-1.5 px-2.5"
                                onClick={() => setShowSearch((v) => !v)}
                            >
                                <Search className="h-3.5 w-3.5" />
                                搜索/替换
                            </Button>
                            {getFileLang(editingFile.name) && (
                                <>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 text-xs gap-1.5 px-2.5"
                                        onClick={() => doFormat(editingFile.content, editingFile.name)}
                                    >
                                        <Code2 className="h-3.5 w-3.5" />
                                        格式化
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 text-xs gap-1.5 px-2.5"
                                        onClick={() => doValidate(editingFile.content, editingFile.name)}
                                    >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        语法检查
                                    </Button>
                                </>
                            )}
                            <div className="ml-auto text-xs text-muted-foreground tabular-nums">
                                {editingFile.content.split("\n").length} 行 · {editingFile.content.length} 字符
                            </div>
                        </div>

                        {/* Search / Replace Panel */}
                        {showSearch && (
                            <div className="px-4 py-2.5 border-b border-border bg-muted/10 shrink-0 space-y-2">
                                <div className="flex items-center gap-2">
                                    <Search className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                    <input
                                        autoFocus
                                        className="h-7 text-xs font-mono flex-1 min-w-0 rounded-md border border-input bg-background px-3 focus:outline-none focus:ring-2 focus:ring-ring"
                                        placeholder="查找..."
                                        value={searchQuery}
                                        onChange={(e) => {
                                            setSearchQuery(e.target.value)
                                            runSearch(editingFile.content, e.target.value)
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") navMatch(e.shiftKey ? -1 : 1)
                                            if (e.key === "Escape") setShowSearch(false)
                                        }}
                                    />
                                    <span className="text-xs text-muted-foreground shrink-0 w-16 text-center tabular-nums">
                                        {searchQuery
                                            ? matchCount > 0
                                                ? `${currentMatchIdx + 1}/${matchCount}`
                                                : "0 结果"
                                            : ""}
                                    </span>
                                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0" onClick={() => navMatch(-1)} disabled={matchCount === 0} title="上一个 (Shift+Enter)">
                                        <ChevronUp className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0" onClick={() => navMatch(1)} disabled={matchCount === 0} title="下一个 (Enter)">
                                        <ChevronDown className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0 shrink-0" onClick={() => { setShowSearch(false); setSearchQuery(""); runSearch(editingFile.content, "") }}>
                                        <X className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs text-muted-foreground w-3.5 text-center shrink-0">↔</span>
                                    <input
                                        className="h-7 text-xs font-mono flex-1 min-w-0 rounded-md border border-input bg-background px-3 focus:outline-none focus:ring-2 focus:ring-ring"
                                        placeholder="替换为..."
                                        value={replaceQuery}
                                        onChange={(e) => setReplaceQuery(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === "Enter") doReplace(editingFile.content)
                                        }}
                                    />
                                    <Button variant="outline" size="sm" className="h-7 text-xs shrink-0" onClick={() => doReplace(editingFile.content)} disabled={matchCount === 0}>
                                        替换
                                    </Button>
                                    <Button variant="outline" size="sm" className="h-7 text-xs shrink-0" onClick={() => doReplaceAll(editingFile.content)} disabled={!searchQuery}>
                                        全部替换
                                    </Button>
                                </div>
                            </div>
                        )}

                        {/* Validation Banner */}
                        {validationMsg && (
                            <div className={`flex items-center gap-2 px-4 py-1.5 text-xs font-medium shrink-0 ${
                                validationMsg.ok
                                    ? "bg-green-500/10 text-green-600 dark:text-green-400 border-b border-green-500/20"
                                    : "bg-red-500/10 text-red-600 dark:text-red-400 border-b border-red-500/20"
                            }`}>
                                {validationMsg.ok
                                    ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                    : <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                }
                                <span className="flex-1 truncate">{validationMsg.text}</span>
                                <button onClick={() => setValidationMsg(null)} className="shrink-0 opacity-60 hover:opacity-100">
                                    <X className="h-3 w-3" />
                                </button>
                            </div>
                        )}

                        {/* Editor Body: line numbers + textarea */}
                        <div className="flex-1 overflow-hidden flex min-h-[500px] m-4 rounded-lg border border-border">
                            {/* Gutter: line numbers */}
                            <div
                                ref={lineNumbersRef}
                                className="overflow-hidden shrink-0 select-none bg-muted/50 border-r border-border"
                                style={{
                                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                    fontSize: '0.875rem',
                                    lineHeight: '1.625',
                                    paddingTop: '1rem',
                                    paddingBottom: '1rem',
                                    paddingLeft: '0.5rem',
                                    paddingRight: '0.75rem',
                                    textAlign: 'right',
                                    color: 'hsl(var(--muted-foreground) / 0.6)',
                                    minWidth: `${Math.max(2, String(editingFile.content.split('\n').length).length) + 1}ch`,
                                }}
                                aria-hidden="true"
                            >
                                {editingFile.content.split('\n').map((_, i) => (
                                    <div key={i}>{i + 1}</div>
                                ))}
                            </div>
                            {/* Textarea */}
                            <textarea
                                ref={textareaRef}
                                className="flex-1 font-mono text-sm p-4 bg-muted/30 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary focus:bg-background resize-none overflow-y-auto leading-relaxed"
                                value={editingFile.content}
                                spellCheck={false}
                                onChange={(e) => {
                                    const newContent = e.target.value
                                    setEditingFile({ ...editingFile, content: newContent })
                                    if (searchQuery) runSearch(newContent, searchQuery)
                                }}
                                onScroll={(e) => {
                                    if (lineNumbersRef.current) {
                                        lineNumbersRef.current.scrollTop = (e.target as HTMLTextAreaElement).scrollTop
                                    }
                                }}
                                onKeyDown={(e) => {
                                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                                        e.preventDefault()
                                        handleSaveFile()
                                    }
                                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
                                        e.preventDefault()
                                        setShowSearch(true)
                                    }
                                }}
                            />
                        </div>

                        {/* Footer */}
                        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-border bg-muted/10 shrink-0">
                            <Button variant="outline" onClick={() => setEditingFile(null)}>
                                {t("Cancel")}
                            </Button>
                            <Button
                                onClick={handleSaveFile}
                                disabled={editingFile.content === editingFile.originalContent}
                                className="shadow-sm"
                            >
                                {t("Save")} & {t("Upload") || "Upload"}
                            </Button>
                        </div>
                    </div>
                </div>
            )}
            <DataTable columns={columns} data={fmEntires} rowComponent={tableRowComponent} />
        </div>
    )
}

export const FMCard = ({ id }: { id?: string }) => {
    const { t } = useTranslation()
    const [open, setOpen] = useState(false)
    const [fm, setFM] = useState<ModelCreateFMResponse | null>(null)
    const [init, setInit] = useState(false)

    const isDesktop = useMediaQuery("(min-width: 640px)")

    const fetchFM = async () => {
        if (id) {
            try {
                setInit(false)
                const createdFM = await createFM(id)
                setFM(createdFM)
            } catch (e) {
                toast(t("Error"), {
                    description: t("Results.UnExpectedError"),
                })
                console.error("fetch error", e)
                return
            }
            setInit(true)
        }
    }

    return isDesktop ? (
        <Sheet
            modal={false}
            open={open}
            onOpenChange={(isOpen) => {
                if (isOpen) setOpen(true)
            }}
        >
            <SheetTrigger asChild>
                <IconButton icon="folder-closed" onClick={fetchFM} />
            </SheetTrigger>
            <SheetContent setOpen={setOpen} className="min-w-[35%]">
                <div className="overflow-auto">
                    <SheetTitle />
                    <SheetHeader className="pb-2">
                        <SheetDescription />
                    </SheetHeader>
                    {fm?.session_id && init ? (
                        <FMComponent
                            className="p-1 space-y-5"
                            wsUrl={`/api/v1/ws/file/${fm.session_id}`}
                        />
                    ) : (
                        <p>{t("Results.TheServerDoesNotOnline")}</p>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    ) : (
        <Drawer>
            <DrawerTrigger asChild>
                <IconButton icon="folder-closed" onClick={fetchFM} />
            </DrawerTrigger>
            <DrawerContent className="min-h-[60%] p-4">
                <div className="overflow-auto">
                    <DrawerTitle />
                    <DrawerHeader className="pb-2">
                        <SheetDescription />
                    </DrawerHeader>
                    {fm?.session_id && init ? (
                        <FMComponent
                            className="p-1 space-y-5"
                            wsUrl={`/api/v1/ws/file/${fm.session_id}`}
                        />
                    ) : (
                        <p>{t("Results.TheServerDoesNotOnline")}</p>
                    )}
                </div>
            </DrawerContent>
        </Drawer>
    )
}
