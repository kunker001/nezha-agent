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
                <main className="h-screen w-screen flex items-center justify-center bg-background">
                    <Outlet />
                </main>
                <Toaster />
            </ThemeProvider>
        )
    }

    if (isAIWorkspace) {
        return (
            <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
                <main className="h-screen w-screen overflow-hidden bg-background p-3 text-sm text-foreground md:p-5">
                    <Outlet />
                </main>
                <Toaster />
            </ThemeProvider>
        )
    }

    return (
        <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
            <div className="flex h-screen w-screen overflow-hidden bg-background text-sm">
                {/* Desktop Sidebar */}
                <Sidebar className="hidden md:flex shrink-0" />

                {/* Main area */}
                <div className="flex flex-col flex-1 min-w-0 h-full overflow-hidden">
                    <Header onMenuClick={() => setMobileOpen(true)} />

                    <main
                        className={`flex-1 ${
                            isTerminalPage
                                ? "overflow-hidden"
                                : "overflow-y-auto"
                        }`}
                    >
                        <div
                            className={`mx-auto w-full max-w-7xl px-5 py-5 ${
                                isTerminalPage ? "h-full min-h-0" : ""
                            }`}
                        >
                            <Outlet />
                        </div>

                        {!isTerminalPage && (
                            <footer className="mt-12 mb-4 text-[11px] text-muted-foreground/30 text-center">
                                © 2019–{new Date().getFullYear()} {t("nezha")} {settingData?.version}
                            </footer>
                        )}
                    </main>
                </div>
            </div>

            {/* Mobile Drawer */}
            <Drawer open={mobileOpen} onOpenChange={setMobileOpen}>
                <DrawerContent className="max-h-[88vh] p-0">
                    <div className="overflow-y-auto">
                        <Sidebar
                            className="border-r-0 w-full"
                            onItemClick={() => setMobileOpen(false)}
                        />
                    </div>
                </DrawerContent>
            </Drawer>

            <Toaster />
        </ThemeProvider>
    )
}
