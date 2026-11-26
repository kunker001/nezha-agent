import { createTerminal } from "@/api/terminal"
import { ModelCreateTerminalResponse } from "@/types"
import { useEffect, useState } from "react"

export default function useTerminal(
    serverId?: number,
    refreshKey = 0,
    forceNew = false,
    sessionId?: string,
) {
    const [terminal, setTerminal] = useState<ModelCreateTerminalResponse | null>(null)

    useEffect(() => {
        if (!serverId) {
            setTerminal(null)
            return
        }
        setTerminal(null)
        let cancelled = false
        createTerminal(serverId, forceNew, sessionId)
            .then((response) => {
                if (!cancelled) setTerminal(response)
            })
            .catch((error) => {
                console.error("Failed to fetch terminal:", error)
            })
        return () => {
            cancelled = true
        }
    }, [refreshKey, serverId, forceNew, sessionId])

    return terminal
}
