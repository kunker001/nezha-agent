
import { render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

vi.mock("sonner", () => ({ toast: () => undefined }))

let mockTerminalResponse: any = null

vi.mock("@/hooks/useTerminal", () => ({
    default: () => mockTerminalResponse,
}))

vi.mock("@/api/fm", () => ({
    createFM: () => new Promise(() => undefined),
}))

vi.mock("@/components/fm", () => ({
    FMComponent: (props: React.ComponentPropsWithoutRef<"div">) => <div {...props} />,
}))

vi.mock("@/lib/utils", () => ({
    sleep: () => Promise.resolve(),
    cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}))

const attachAddonInstances: { ws: WebSocket }[] = []
const terminalWriteCalls: string[] = []
const terminalOpenElements: HTMLElement[] = []
vi.mock("@xterm/addon-attach", () => ({
    AttachAddon: class {
        ws: WebSocket
        constructor(ws: WebSocket) {
            this.ws = ws
            attachAddonInstances.push(this)
        }
        activate() {}
        dispose() {}
    },
}))

vi.mock("@xterm/addon-fit", () => ({
    FitAddon: class {
        activate() {}
        dispose() {}
        fit() {}
        proposeDimensions() {
            return { rows: 24, cols: 80 }
        }
    },
}))

vi.mock("@xterm/xterm", () => ({
    Terminal: class {
        loadAddon() {}
        open(element: HTMLElement) {
            terminalOpenElements.push(element)
        }
        dispose() {}
        write(data: string) {
            terminalWriteCalls.push(data)
        }
    },
}))

class FakeWebSocket {
    static instances: FakeWebSocket[] = []
    url: string
    binaryType = "arraybuffer"
    onopen: ((ev: Event) => unknown) | null = null
    onclose: ((ev: Event) => unknown) | null = null
    onerror: ((ev: Event) => unknown) | null = null
    onmessage: ((ev: MessageEvent) => unknown) | null = null
    readyState = 0
    closeCalls = 0

    constructor(url: string | URL) {
        this.url = url.toString()
        FakeWebSocket.instances.push(this)
    }

    close() {
        this.closeCalls += 1
        this.readyState = 3
    }

    send() {}
    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() {
        return true
    }
}

beforeEach(() => {
    FakeWebSocket.instances = []
    attachAddonInstances.length = 0
    terminalWriteCalls.length = 0
    terminalOpenElements.length = 0
    ;(globalThis as { WebSocket: typeof WebSocket }).WebSocket =
        FakeWebSocket as unknown as typeof WebSocket
})

afterEach(() => {
    vi.clearAllMocks()
})

test("XtermComponent closes the previous WebSocket and re-attaches xterm when wsUrl changes", async () => {
    const { XtermComponent } = await import("../components/terminal")
    const noop = () => undefined

    const { rerender } = render(
        <XtermComponent wsUrl="/api/v1/ws/terminal/session-1" setClose={noop} />,
    )

    expect(FakeWebSocket.instances).toHaveLength(1)
    const firstSocket = FakeWebSocket.instances[0]
    expect(attachAddonInstances).toHaveLength(1)
    expect(attachAddonInstances[0].ws).toBe(firstSocket as unknown as WebSocket)

    rerender(<XtermComponent wsUrl="/api/v1/ws/terminal/session-2" setClose={noop} />)

    expect(FakeWebSocket.instances).toHaveLength(2)
    const secondSocket = FakeWebSocket.instances[1]
    expect(firstSocket.closeCalls).toBeGreaterThanOrEqual(1)
    expect(attachAddonInstances).toHaveLength(2)
    expect(attachAddonInstances[1].ws).toBe(secondSocket as unknown as WebSocket)
})

test("XtermComponent writes AI command output into the same terminal once", async () => {
    const { XtermComponent } = await import("../components/terminal")
    const noop = () => undefined
    const first = { id: "run-1", text: "$ uptime\r\nup 5 minutes\r\n" }

    const { rerender } = render(
        <XtermComponent
            wsUrl="/api/v1/ws/terminal/session-1"
            setClose={noop}
            externalWrites={[first]}
        />,
    )

    expect(terminalWriteCalls).toEqual([first.text])

    const second = { id: "run-2", text: "$ df -h\r\n/dev/sda 40%\r\n" }
    rerender(
        <XtermComponent
            wsUrl="/api/v1/ws/terminal/session-1"
            setClose={noop}
            externalWrites={[first, second]}
        />,
    )

    expect(terminalWriteCalls).toEqual([first.text, second.text])
})

test("XtermComponent returns the cursor to column zero for AI output line feeds", async () => {
    const { XtermComponent } = await import("../components/terminal")
    const noop = () => undefined
    const output = {
        id: "run-lf",
        text: "$ free -h\nMem: 15Gi 3Gi 12Gi\r\nSwap: 0B 0B 0B\n",
    }

    render(
        <XtermComponent
            wsUrl="/api/v1/ws/terminal/session-1"
            setClose={noop}
            externalWrites={[output]}
        />,
    )

    expect(terminalWriteCalls).toEqual([
        "$ free -h\r\nMem: 15Gi 3Gi 12Gi\r\nSwap: 0B 0B 0B\r\n",
    ])
})

test("XtermComponent keeps long output on a horizontally scrollable terminal surface", async () => {
    const { XtermComponent } = await import("../components/terminal")
    const noop = () => undefined

    const { container } = render(
        <XtermComponent
            className="h-full overflow-hidden"
            wsUrl="/api/v1/ws/terminal/session-1"
            setClose={noop}
        />,
    )

    const scrollContainer = container.firstElementChild as HTMLElement
    expect(scrollContainer.className).toContain("overflow-x-auto")
    expect(terminalOpenElements).toHaveLength(1)
    expect(terminalOpenElements[0]).not.toBe(scrollContainer)
    expect(terminalOpenElements[0].className).toContain("min-w-[1800px]")
})

test("TerminalPage lets the terminal area shrink inside the dashboard viewport", async () => {
    const { TerminalPage } = await import("../components/terminal")

    render(
        <MemoryRouter initialEntries={["/dashboard/terminal/1"]}>
            <Routes>
                <Route path="/dashboard/terminal/:id" element={<TerminalPage />} />
            </Routes>
        </MemoryRouter>,
    )

    const page = screen.getByRole("heading", { name: "Terminal (1)" }).parentElement?.parentElement?.parentElement
    expect(page?.className).toContain("h-full")
    expect(page?.className).toContain("min-h-0")
    expect(page?.className).toContain("flex-col")

    const workArea = page?.querySelector("[data-testid='terminal-work-area']")
    expect(workArea?.className).toContain("flex-1")
    expect(workArea?.className).toContain("min-h-0")
    expect(workArea?.className).not.toContain("min-h-[500px]")
})

test("TerminalPage displays server name when available", async () => {
    mockTerminalResponse = {
        session_id: "test-session-12345678",
        server_id: 1,
        server_name: "Production-Server-01",
    }

    const { TerminalPage } = await import("../components/terminal")

    render(
        <MemoryRouter initialEntries={["/dashboard/terminal/1"]}>
            <Routes>
                <Route path="/dashboard/terminal/:id" element={<TerminalPage />} />
            </Routes>
        </MemoryRouter>,
    )

    expect(screen.getByRole("heading", { name: "Production-Server-01 (1)" })).toBeDefined()
    expect(screen.getByText("Session: test-ses")).toBeDefined()
})
