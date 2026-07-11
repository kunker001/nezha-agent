import { createTerminal } from "@/api/terminal"
import { ModelCreateTerminalResponse } from "@/types"
import { useEffect, useState } from "react"

export default function useTerminal(serverId?: number, refreshKey = 0) {
    const [terminal, setTerminal] = useState<ModelCreateTerminalResponse | null>(null)

    useEffect(() => {
        if (!serverId) {
            setTerminal(null)
            return
        }
        setTerminal(null)
        let cancelled = false
        createTerminal(serverId)
            .then((response) => {
                if (!cancelled) setTerminal(response)
            })
            .catch((error) => {
                console.error("Failed to fetch terminal:", error)
            })
        return () => {
            cancelled = true
        }
    }, [refreshKey, serverId])

    return terminal
}
