let receivedLength = 0
let expectedLength = 0
let root: FileSystemDirectoryHandle | null = null
let draftHandle: FileSystemFileHandle | null = null
let accessHandle: FileSystemSyncAccessHandle | null = null

let chunks: ArrayBuffer[] = []
let useInMemoryFallback = false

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
                chunks = [dataChunk]
            } else {
                if (!accessHandle) {
                    throw new Error("accessHandle is undefined")
                }
                accessHandle.write(dataChunk, { at: 0 })
            }
            
            const progress = "got handle"
            postMessage({ type: 1, progress: progress })
            break
        }
        case Operation.WriteChunks: {
            if (useInMemoryFallback) {
                chunks.push(arrayBuffer)
                receivedLength += arrayBuffer.byteLength

                if (receivedLength === expectedLength) {
                    const blob = new Blob(chunks, { type: "application/octet-stream" })
                    postMessage({ type: 2, blob: blob, fileName: fileName })
                    chunks = []
                }
            } else {
                if (!accessHandle) {
                    throw new Error("accessHandle is undefined")
                }

                accessHandle.write(arrayBuffer, { at: receivedLength })
                receivedLength += arrayBuffer.byteLength

                if (receivedLength === expectedLength) {
                    accessHandle.flush()
                    accessHandle.close()

                    if (!draftHandle) {
                        throw new Error("draftHandle is undefined")
                    }
                    const fileBlob = await draftHandle.getFile()
                    const blob = new Blob([fileBlob], { type: "application/octet-stream" })

                    postMessage({ type: 2, blob: blob, fileName: fileName })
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
