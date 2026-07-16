import { ModelServer } from "@/types"

export const SERVER_ONLINE_WINDOW_MS = 90_000

export function isServerOnline(server: Pick<ModelServer, "last_active">, now = Date.now()) {
    const lastActive = new Date(server.last_active).getTime()
    return Number.isFinite(lastActive) && now - lastActive < SERVER_ONLINE_WINDOW_MS
}

export function sortServersOnlineFirst(servers: ModelServer[], now = Date.now()) {
    return servers
        .map((server, index) => ({ server, index, online: isServerOnline(server, now) }))
        .sort((a, b) => Number(b.online) - Number(a.online) || a.index - b.index)
        .map(({ server }) => server)
}
