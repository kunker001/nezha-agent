import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, expect, test, vi } from "vitest"

import AIPage from "../routes/ai"

const chatWithAIModel = vi.fn()
const executeAICommand = vi.fn()
const listAIConversationMessages = vi.fn()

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
                CreateAIModel: "Create AI model",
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
    default: () => null,
}))

vi.mock("@/components/terminal", () => ({
    XtermComponent: () => <div data-testid="xterm" />,
}))

vi.mock("@/api/server", () => ({
    getServers: () => Promise.resolve([{ id: 7, name: "edge-7" }]),
}))

vi.mock("@/api/ai", () => ({
    AI_PROVIDER_OPTIONS: [{ value: "deepseek", label: "DeepSeek" }],
    chatWithAIModel: (...args: unknown[]) => chatWithAIModel(...args),
    createAIModel: vi.fn(),
    deleteAIModel: vi.fn(),
    executeAICommand: (...args: unknown[]) => executeAICommand(...args),
    listAIConversationMessages: (...args: unknown[]) => listAIConversationMessages(...args),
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
    chatWithAIModel.mockResolvedValue({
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
    })
    executeAICommand.mockResolvedValue({
        exit_code: 0,
        stdout: "manual ok\n",
        stderr: "",
        duration_ms: 12,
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
    await screen.findByText("$ uptime -p")
    await screen.findByText("up 5 minutes")
})

test("right terminal command runner executes through the AI exec API and displays output", async () => {
    renderAIPage()

    const command = await screen.findByLabelText("Command")
    fireEvent.change(command, { target: { value: "uptime" } })
    fireEvent.click(screen.getByRole("button", { name: "Run command" }))

    await waitFor(() =>
        expect(executeAICommand).toHaveBeenCalledWith(
            expect.objectContaining({ server_id: 7, cmd: "uptime" }),
        ),
    )
    await screen.findByText("manual ok")
})
