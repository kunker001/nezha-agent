import Header from "@/components/header"
import { Sidebar } from "@/components/sidebar"
import { ThemeProvider } from "@/components/theme-provider"
import { Drawer, DrawerContent } from "@/components/ui/drawer"
import { Toaster } from "@/components/ui/sonner"
import useSetting from "@/hooks/useSetting"
import i18n from "@/lib/i18n"
import { InjectContext } from "@/lib/inject"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Outlet, useLocation } from "react-router-dom"

export default function Root() {
    const { t } = useTranslation()
    const { data: settingData, error } = useSetting()
    const location = useLocation()
    const [mobileOpen, setMobileOpen] = useState(false)

    useEffect(() => {
        document.title = settingData?.config?.site_name || "哪吒监控 Nezha Monitoring"
    }, [settingData?.config?.site_name])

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
            <div className="flex h-svh w-full overflow-hidden bg-background">
                <Sidebar className="hidden md:flex" />

                <div className="flex min-w-0 flex-1 flex-col">
                    <Header onMenuClick={() => setMobileOpen(true)} />

                    <main
                        className={
                            isTerminalPage
                                ? "min-h-0 flex-1 overflow-hidden"
                                : "flex-1 overflow-y-auto"
                        }
                    >
                        <div
                            className={
                                isTerminalPage
                                    ? "h-full min-h-0 p-4 md:p-6"
                                    : "mx-auto w-full max-w-7xl p-4 md:p-6"
                            }
                        >
                            <Outlet />
                        </div>

                        {!isTerminalPage && (
                            <footer className="pb-6 text-center text-xs text-muted-foreground">
                                © 2019–{new Date().getFullYear()} {t("nezha")}{" "}
                                {settingData?.version}
                            </footer>
                        )}
                    </main>
                </div>
            </div>

            <Drawer open={mobileOpen} onOpenChange={setMobileOpen}>
                <DrawerContent className="max-h-[90vh] p-0">
                    <div className="overflow-y-auto">
                        <Sidebar
                            className="w-full border-r-0"
                            onItemClick={() => setMobileOpen(false)}
                        />
                    </div>
                </DrawerContent>
            </Drawer>

            <Toaster richColors closeButton position="top-center" />
        </ThemeProvider>
    )
}
