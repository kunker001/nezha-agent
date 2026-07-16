import { describe, expect, test, vi } from "vitest"

import { isServerOnline, sortServersOnlineFirst } from "@/lib/server-status"
import { ModelServer } from "@/types"

const NOW = new Date("2026-07-16T06:00:00.000Z").getTime()

function server(id: number, lastActive: string) {
    return { id, last_active: lastActive } as ModelServer
}

describe("server status", () => {
    test("treats a server active within 90 seconds as online", () => {
        expect(isServerOnline(server(1, "2026-07-16T05:59:00.000Z"), NOW)).toBe(true)
        expect(isServerOnline(server(2, "2026-07-16T05:58:30.000Z"), NOW)).toBe(false)
        expect(isServerOnline(server(3, ""), NOW)).toBe(false)
    })

    test("places online servers first and preserves the existing order within each status", () => {
        const servers = [
            server(1, "2026-07-16T05:55:00.000Z"),
            server(2, "2026-07-16T05:59:30.000Z"),
            server(3, "2026-07-16T05:54:00.000Z"),
            server(4, "2026-07-16T05:59:45.000Z"),
        ]

        expect(sortServersOnlineFirst(servers, NOW).map(({ id }) => id)).toEqual([2, 4, 1, 3])
        expect(servers.map(({ id }) => id)).toEqual([1, 2, 3, 4])
    })

    test("uses the current time by default", () => {
        vi.setSystemTime(NOW)
        expect(isServerOnline(server(1, "2026-07-16T05:59:45.000Z"))).toBe(true)
        vi.useRealTimers()
    })
})
