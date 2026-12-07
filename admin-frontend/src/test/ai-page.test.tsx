import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, test, vi } from "vitest"

import AIPage from "../routes/ai"

const chatWithAIModel = vi.fn()
const streamChatWithAIModel = vi.fn()
const listAIConversationMessages = vi.fn()
const listAIToolApprovals = vi.fn()
const decideAIToolApproval = vi.fn()
const cancelAIConversationOperation = vi.fn()
const updateAIConversation = vi.fn()
const deleteAIConversation = vi.fn()
const testAIModel = vi.fn()

vi.mock("sonner", () => ({ toast: () => undefined }))

vi.mock("react-i18next", () => ({
    initReactI18next: {
        type: "3rdParty",
        init: () => undefined,
    },
    useTranslation: () => ({
        t: (key: string, params?: Record<string, unknown>) => {
            const labels: Record<string, string> = {
                AIOps: "AI Ops",
                AIOpsWorkspaceHint: "AI Ops workspace",
                AIOpsChat: "AI Ops chat",
                AIHistory: "History",
                AIHistoryTitle: "History",
                AINewChat: "New chat",
                AIMessage: "Message",
                Send: "Send",
                SelectAIModel: "Select model",
                AIEmptyChat: "Empty chat",
                AISSHTerminal: "Live SSH terminal",
                AISSHTerminalHint: "Select server",
                AITerminalConnecting: "Connecting",
                AITerminalConnected: "Connected",
                AITerminalDisconnected: "Disconnected",
                AITerminalReconnect: "Reconnect",
                AITerminalFullscreen: "Fullscreen terminal",
                AITerminalOpenStandalone: "Open standalone terminal",
                AIOpsPermissionMode: "AI permission",
                AIPermissionConfirm: "Confirm",
                AIPermissionConfirmHint: "Ask before acting",
                AIPermissionAuto: "Auto",
                AIPermissionAutoHint: "Run allowed commands",
                AIPermissionObserver: "Observe",
                AIPermissionObserverHint: "Read only",
                AITerminalCommandConsole: "AI command console",
                AICommand: "Command",
                AIRunCommand: "Run command",
                AICommandEmptyOutput: "Command output will appear here.",
                BackToDashboard: "Back to dashboard",
                Results: "Results",
                Loading: "Loading",
                NoResults: "No results",
                Untitled: "Untitled",
                You: "You",
                AIAnswer: "Answer",
                AIToolCalls: "Tool calls",
                AIApprovalRequired: "Approval required",
                AIApprovalApproved: "Approved",
                AIApprovalRejected: "Rejected",
                AIApprovalExecuting: "Executing...",
                AIApprovalProcessing: "Processing...",
                AIApproveCommand: "Approve",
                AIDenyCommand: "Deny",
                CreateAIModel: "Create AI model",
                AIStopGeneration: "Stop generation",
                AIThinking: "Thinking...",
                AIModelTest: "Test connection",
                AIQuickCommands: "Quick Ops commands",
                AIQuickStatus: "Health check",
                AIQuickStatusDesc: "Inspect uptime, load, CPU, memory, and services",
            }
            if (key === "AIOpsSteps") return `${params?.count} steps`
            return labels[key] ?? key
        },
    }),
}))

vi.mock("@/hooks/useAuth", () => ({
    useAuth: () => ({ profile: { role: 0 }, loading: false }),
}))

vi.mock("@/hooks/useTerminal", () => ({
    default: () => ({ session_id: "terminal-session" }),
}))

vi.mock("@/components/terminal", () => ({
    XtermComponent: ({
        externalWrites = [],
    }: {
        externalWrites?: Array<{ id: string; text: string }>
    }) => (
        <div data-testid="xterm">
            {externalWrites.flatMap((item) =>
                item.text
                    .split(/\r?\n/)
                    .filter(Boolean)
                    .map((line, index) => <div key={`${item.id}-${index}`}>{line}</div>),
            )}
        </div>
    ),
}))

vi.mock("@/api/server", () => ({
    getServers: () => Promise.resolve([{ id: 7, name: "edge-7" }]),
}))

vi.mock("@/api/ai", () => ({
    AI_PROVIDER_OPTIONS: [{ value: "deepseek", label: "DeepSeek" }],
    chatWithAIModel: (...args: unknown[]) => chatWithAIModel(...args),
    streamChatWithAIModel: (...args: unknown[]) => streamChatWithAIModel(...args),
    decideAIToolApproval: (...args: unknown[]) => decideAIToolApproval(...args),
    cancelAIConversationOperation: (...args: unknown[]) => cancelAIConversationOperation(...args),
    createAIModel: vi.fn(),
    deleteAIModel: vi.fn(),
    deleteAIConversation: (...args: unknown[]) => deleteAIConversation(...args),
    updateAIConversation: (...args: unknown[]) => updateAIConversation(...args),
    testAIModel: (...args: unknown[]) => testAIModel(...args),
    listAIConversationMessages: (...args: unknown[]) => listAIConversationMessages(...args),
    listAIToolApprovals: (...args: unknown[]) => listAIToolApprovals(...args),
    listAIConversations: () =>
        Promise.resolve([
            {
                id: 8,
                model_id: 1,
                title: "disk check",
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
            },
        ]),
    listAIModels: () =>
        Promise.resolve([
            {
                id: 1,
                user_id: 1,
                name: "ops",
                provider: "deepseek",
                base_url: "https://api.deepseek.com",
                model: "deepseek-chat",
                enabled: true,
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
            },
        ]),
    updateAIModel: vi.fn(),
}))

function renderAIPage() {
    return render(
        <MemoryRouter initialEntries={["/dashboard/terminal/ai?server_id=7"]}>
            <AIPage />
        </MemoryRouter>,
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    listAIConversationMessages.mockResolvedValue([
        {
            id: 1,
            conversation_id: 8,
            role: "assistant",
            content: "disk is healthy",
            created_at: "2026-01-01T00:00:00Z",
        },
    ])
    listAIToolApprovals.mockResolvedValue([])
    const defaultChatResult = {
        conversation_id: 9,
        answer: "Command completed.",
        permission_mode: "confirm",
        status: "completed",
        tool_calls: [
            {
                id: "call-1",
                name: "server_exec",
                arguments: { server_id: 7, cmd: "uptime", args: ["-p"] },
                result: { exit_code: 0, stdout: "up 5 minutes\n", stderr: "", duration_ms: 15 },
                status: "completed",
            },
        ],
    }
    chatWithAIModel.mockResolvedValue(defaultChatResult)
    streamChatWithAIModel.mockImplementation(async (req: unknown) => chatWithAIModel(req))
    decideAIToolApproval.mockResolvedValue({
        approval: {
            id: 31,
            status: "approved",
            tool_name: "server_exec",
            arguments: { server_id: 7, cmd: "uptime", args: ["-p"] },
        },
    })
})

test("AI page opens history from a top button instead of showing it inline", async () => {
    renderAIPage()

    await screen.findByText("AI Ops chat")
    expect(screen.queryByText("disk check")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: /History/ }))

    await screen.findByText("disk check")
    fireEvent.click(screen.getByText("disk check"))

    await waitFor(() => expect(listAIConversationMessages).toHaveBeenCalledWith(8))
    await screen.findByText("disk is healthy")
})

test("AI chat header wraps its actions without squeezing the title", async () => {
    renderAIPage()

    const title = await screen.findByText("AI Ops chat")
    const titleRow = title.closest("div.flex")
    const header = titleRow?.parentElement?.parentElement

    expect(title.className).toContain("whitespace-nowrap")
    expect(titleRow?.parentElement?.className).toContain("min-w-28")
    expect(header?.className).toContain("flex-wrap")
})

test("AI page fixes the server from the server-list entry without a server selector", async () => {
    renderAIPage()

    expect(await screen.findAllByText("#7 edge-7")).toHaveLength(1)
    expect(screen.getAllByRole("combobox")).toHaveLength(2)
})

test("AI chat sends confirm permission mode and mirrors executed commands in the right terminal", async () => {
    renderAIPage()

    const message = await screen.findByPlaceholderText("Message")
    fireEvent.change(message, { target: { value: "check uptime" } })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    await waitFor(() =>
        expect(chatWithAIModel).toHaveBeenCalledWith(
            expect.objectContaining({ permission_mode: "confirm" }),
        ),
    )
    await screen.findByText(/\$ uptime -p/)
    await screen.findByText("up 5 minutes")
})

test("AI page uses the user terminal without rendering a separate command console", async () => {
    renderAIPage()

    await screen.findByText("Live SSH terminal")
    expect(screen.queryByLabelText("Command")).toBeNull()
    expect(screen.queryByText("AI command console")).toBeNull()
})

test("AI tool details collapse under the command and approval controls disappear after decision", async () => {
    let resolveApproval: (value: unknown) => void = () => undefined
    decideAIToolApproval.mockImplementationOnce(
        () => new Promise((resolve) => (resolveApproval = resolve)),
    )
    chatWithAIModel.mockResolvedValueOnce({
        conversation_id: 9,
        answer: "Waiting for approval.",
        permission_mode: "confirm",
        status: "approval_required",
        tool_calls: [
            {
                id: "call-approval",
                approval_id: 31,
                name: "server_exec",
                arguments: { server_id: 7, cmd: "sh", args: ["-c", "free -h"] },
                status: "approval_required",
                requires_approval: true,
            },
        ],
    })
    renderAIPage()

    fireEvent.change(await screen.findByPlaceholderText("Message"), {
        target: { value: "check memory" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send" }))

    const commandSummary = await screen.findByText("sh -c free -h")
    expect(commandSummary.closest("details")?.hasAttribute("open")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Approve" }))

    const executingButton = await screen.findByRole("button", { name: "Executing..." })
    expect((executingButton as HTMLButtonElement).disabled).toBe(true)
    expect(executingButton.querySelector(".animate-spin")).not.toBeNull()
    expect((screen.getByRole("button", { name: "Deny" }) as HTMLButtonElement).disabled).toBe(true)

    await act(async () => {
        resolveApproval({
            approval: {
                id: 31,
                status: "approved",
                tool_name: "server_exec",
                arguments: { server_id: 7, cmd: "sh", args: ["-c", "free -h"] },
            },
        })
    })
    await screen.findByText("Approved")
    expect(decideAIToolApproval).toHaveBeenCalledWith(31, { approved: true })
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull()
})

test("AI page restores pending approvals when loading a historical conversation", async () => {
    listAIToolApprovals.mockResolvedValueOnce([
        {
            id: 42,
            conversation_id: 8,
            batch_id: "b1",
            tool_call_id: "call-fs",
            tool_name: "fs_write",
            arguments: { server_id: 7, path: "/etc/nginx/test.conf", content: "ok" },
            status: "pending",
            expires_at: "2026-12-31T00:00:00Z",
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
        },
    ])
    renderAIPage()

    fireEvent.click(await screen.findByRole("button", { name: /History/ }))
    fireEvent.click(await screen.findByText("disk check"))

    await screen.findByText("fs_write: /etc/nginx/test.conf")
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy()
})

test("AI page opens slash quick ops menu when typing /", async () => {
    renderAIPage()

    const textarea = await screen.findByPlaceholderText("Message")
    fireEvent.change(textarea, { target: { value: "/st" } })

    const listbox = await screen.findByRole("listbox", { name: "Quick Ops commands" })
    expect(listbox.textContent).toContain("/status")
})
