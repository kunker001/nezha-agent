// NOTE: Do not modify the import order unless absolutely necessary.
import { lazy, Suspense } from "react"
import { createRoot } from "react-dom/client"
import { RouterProvider, createBrowserRouter } from "react-router-dom"

import "./index.css"
import "./lib/i18n"

import { AuthProvider } from "./hooks/useAuth"
import { NotificationProvider } from "./hooks/useNotfication"
import { ServerProvider } from "./hooks/useServer"

import Root from "./routes/root"
import ErrorPage from "./error-page"

import ProtectedRoute from "./routes/protect"
import ServerPage from "./routes/server"

const AlertRulePage = lazy(() => import("./routes/alert-rule"))
const AIPage = lazy(() => import("./routes/ai"))
const ApiTokensPage = lazy(() => import("./routes/api-tokens"))
const CapturePage = lazy(() => import("./routes/capture"))
const ConnectivityLogPage = lazy(() => import("./routes/connectivity-log"))
const CronPage = lazy(() => import("./routes/cron"))
const DeployPage = lazy(() => import("./routes/deploy"))
const DiskAnalysisPage = lazy(() => import("./routes/disk-analysis"))
const LoginPage = lazy(() => import("./routes/login"))
const NotificationGroupPage = lazy(() => import("./routes/notification-group"))
const NotificationPage = lazy(() => import("./routes/notification"))
const OnlineUserPage = lazy(() => import("./routes/online-user"))
const PortForwardPage = lazy(() => import("./routes/port_forward"))
const ProfilePage = lazy(() => import("./routes/profile"))
const ResourceMonitorPage = lazy(() => import("./routes/resource-monitor"))
const ServerGroupPage = lazy(() => import("./routes/server-group"))
const ServicePage = lazy(() => import("./routes/service"))
const SettingsPage = lazy(() => import("./routes/settings"))
const TerminalPage = lazy(() =>
    import("./components/terminal").then((module) => ({ default: module.TerminalPage })),
)
const UserPage = lazy(() => import("./routes/user"))
const WAFPage = lazy(() => import("./routes/waf"))
const RejectedAgentDevicesPage = lazy(() => import("./routes/rejected-agent-devices"))

const router = createBrowserRouter([
    {
        path: "/dashboard",
        element: (
            <AuthProvider>
                <ProtectedRoute>
                    <Root />
                </ProtectedRoute>
            </AuthProvider>
        ),
        errorElement: <ErrorPage />,
        children: [
            {
                path: "/dashboard/login",
                element: <LoginPage />,
            },
            {
                path: "/dashboard",
                element: (
                    <ServerProvider withServerGroup>
                        <ServerPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/service",
                element: (
                    <ServerProvider withServer>
                        <NotificationProvider withNotifierGroup>
                            <ServicePage />
                        </NotificationProvider>
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/cron",
                element: (
                    <ServerProvider withServer>
                        <NotificationProvider withNotifierGroup>
                            <CronPage />
                        </NotificationProvider>
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/alert-rule",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <AlertRulePage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/port-forward",
                element: (
                    <ServerProvider withServer withServerGroup>
                        <PortForwardPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/server-group",
                element: (
                    <ServerProvider withServer>
                        <ServerGroupPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/notification-group",
                element: (
                    <NotificationProvider withNotifier>
                        <NotificationGroupPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/terminal/ai",
                element: <AIPage />,
            },
            {
                path: "/dashboard/deploy",
                element: (
                    <ServerProvider withServer>
                        <DeployPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/capture",
                element: (
                    <ServerProvider withServer>
                        <CapturePage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/disk-analysis",
                element: (
                    <ServerProvider withServer>
                        <DiskAnalysisPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/resource-monitor",
                element: (
                    <ServerProvider withServer>
                        <ResourceMonitorPage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/terminal/:id",
                element: <TerminalPage />,
            },
            {
                path: "/dashboard/notification",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <NotificationPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/profile",
                element: (
                    <ServerProvider withServer withServerGroup>
                        <ProfilePage />
                    </ServerProvider>
                ),
            },
            {
                path: "/dashboard/settings",
                element: (
                    <NotificationProvider withNotifierGroup>
                        <SettingsPage />
                    </NotificationProvider>
                ),
            },
            {
                path: "/dashboard/settings/user",
                element: <UserPage />,
            },
            {
                path: "/dashboard/settings/waf",
                element: <WAFPage />,
            },
            {
                path: "/dashboard/settings/rejected-agent-devices",
                element: <RejectedAgentDevicesPage />,
            },
            {
                path: "/dashboard/settings/online-user",
                element: <OnlineUserPage />,
            },
            {
                path: "/dashboard/settings/api-tokens",
                element: <ApiTokensPage />,
            },
            {
                path: "/dashboard/settings/connectivity-log",
                element: <ConnectivityLogPage />,
            },
        ],
    },
])

createRoot(document.getElementById("root")!).render(
    <Suspense fallback={<div className="h-screen w-screen bg-background" />}>
        <RouterProvider router={router} />
    </Suspense>,
)
