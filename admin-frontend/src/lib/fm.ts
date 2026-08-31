let receivedLength = 0
let expectedLength = 0
let root: FileSystemDirectoryHandle | null = null
let draftHandle: FileSystemFileHandle | null = null
let accessHandle: FileSystemSyncAccessHandle | null = null

let chunks: ArrayBuffer[] = []
let useInMemoryFallback = false

const finishFile = async (fileName: string) => {
    if (useInMemoryFallback) {
        const blob = new Blob(chunks, { type: "application/octet-stream" })
        postMessage({ type: 2, blob, fileName })
        chunks = []
        return
    }

    if (!accessHandle || !draftHandle) {
        throw new Error("file handle is unavailable")
    }
    accessHandle.flush()
    accessHandle.close()
    accessHandle = null
    const fileBlob = await draftHandle.getFile()
    postMessage({ type: 2, blob: fileBlob, fileName })
}

enum Operation {
    WriteHeader = 1,
    WriteChunks,
    DeleteFiles,
}

onmessage = async function (event) {
    try {
        const { operation, arrayBuffer, fileName } = event.data

        switch (operation) {
            case Operation.WriteHeader: {
                const dataView = new DataView(arrayBuffer)
                expectedLength = Number(dataView.getBigUint64(4, false))
                receivedLength = 0
                useInMemoryFallback = false

                // Create a new temporary file
                if (!navigator.storage?.getDirectory) {
                    useInMemoryFallback = true
                } else {
                    try {
                        root = await navigator.storage.getDirectory()
                        draftHandle = await root.getFileHandle(fileName, { create: true })
                        accessHandle = await draftHandle.createSyncAccessHandle()
                    } catch (e) {
                        useInMemoryFallback = true
                    }
                }

                // Inform that file handle is created
                const dataChunk = arrayBuffer.slice(12)
                receivedLength += dataChunk.byteLength

                if (useInMemoryFallback) {
                    chunks = dataChunk.byteLength > 0 ? [dataChunk] : []
                } else if (dataChunk.byteLength > 0) {
                    if (!accessHandle) {
                        throw new Error("accessHandle is undefined")
                    }
                    accessHandle.write(dataChunk, { at: 0 })
                }

                if (receivedLength === expectedLength) {
                    await finishFile(fileName)
                }

                const progress = "got handle"
                postMessage({ type: 1, progress: progress })
                break
            }
            case Operation.WriteChunks: {
                if (useInMemoryFallback) {
                    if (arrayBuffer.byteLength > 0) chunks.push(arrayBuffer)
                    receivedLength += arrayBuffer.byteLength

                    if (receivedLength === expectedLength) {
                        await finishFile(fileName)
                    }
                } else {
                    if (!accessHandle) {
                        throw new Error("accessHandle is undefined")
                    }

                    // Some agents emit an empty terminal frame. Chromium's
                    // OPFS sync handle rejects a zero-byte write with
                    // "requested file is empty"; it carries no data and can
                    // be safely ignored.
                    if (arrayBuffer.byteLength > 0) {
                        accessHandle.write(arrayBuffer, { at: receivedLength })
                        receivedLength += arrayBuffer.byteLength
                    }

                    if (receivedLength === expectedLength) {
                        await finishFile(fileName)
                    }
                }
                break
            }
            case Operation.DeleteFiles: {
                chunks = []
                if (root) {
                    for await (const [name, handle] of root.entries()) {
                        if (handle.kind === "file") {
                            await root.removeEntry(name)
                        } else if (handle.kind === "directory") {
                            await root.removeEntry(name, { recursive: true })
                        }
                    }
                }
                break
            }
        }
    } catch (error) {
        if (error instanceof Error) postMessage({ type: 0, error: error.message })
    }
}
