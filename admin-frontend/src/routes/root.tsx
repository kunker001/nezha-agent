import { AppShell } from "@astryxdesign/core/AppShell"
import Header from "@/components/header"
import { Sidebar } from "@/components/sidebar"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import useSetting from "@/hooks/useSetting"
import i18n from "@/lib/i18n"
import { InjectContext } from "@/lib/inject"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { Outlet, useLocation } from "react-router-dom"

export default function Root() {
    const { t } = useTranslation()
    const { data: settingData, error } = useSetting()
    const location = useLocation()

    useEffect(() => {
        document.title = settingData?.config?.site_name || t("nezha")
    }, [settingData?.config?.site_name, t])

    useEffect(() => {
        if (settingData?.config?.custom_code_dashboard) {
            InjectContext(settingData?.config?.custom_code_dashboard)
        }
    }, [settingData?.config?.custom_code_dashboard])

    useEffect(() => {
        if (settingData?.config?.language && !localStorage.getItem("language")) {
            i18n.changeLanguage(settingData?.config?.language)
        }
    }, [settingData?.config?.language])

    if (error) throw error

    const isLoginPage = location.pathname === "/dashboard/login"
    const isAIWorkspace = location.pathname === "/dashboard/terminal/ai"
    const isTerminalPage = location.pathname.startsWith("/dashboard/terminal/")

    if (isLoginPage) {
        return (
            <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
                <main className="flex min-h-svh w-full items-center justify-center bg-background p-4">
                    <Outlet />
                </main>
                <Toaster richColors closeButton position="top-center" />
            </ThemeProvider>
        )
    }

    if (isAIWorkspace) {
        return (
            <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
                <main className="h-svh w-full overflow-hidden bg-background p-3 text-sm md:p-5">
                    <Outlet />
                </main>
                <Toaster richColors closeButton position="top-center" />
            </ThemeProvider>
        )
    }

    return (
        <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
            <AppShell
                variant="elevated"
                height="fill"
                topNav={<Header />}
                sideNav={<Sidebar />}
                contentPadding={isTerminalPage ? 2 : 4}
            >
                <div className={isTerminalPage ? "h-full min-h-0" : "flex min-h-full flex-col"}>
                    <div className={isTerminalPage ? "h-full min-h-0" : "flex-1"}>
                        <Outlet />
                    </div>
                </div>
            </AppShell>

            <Toaster richColors closeButton position="top-center" />
        </ThemeProvider>
    )
}
