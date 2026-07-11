import Header from "@/components/header"
import { Sidebar } from "@/components/sidebar"
import { ThemeProvider } from "@/components/theme-provider"
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from "@/components/ui/drawer"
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

    if (error) {
        throw error
    }

    if (!settingData) {
        return null
    }

    const isLoginPage = location.pathname === "/dashboard/login"
    const isAIWorkspace = location.pathname === "/dashboard/terminal/ai"
    const isTerminalPage = location.pathname.startsWith("/dashboard/terminal/")

    if (isLoginPage) {
        return (
            <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
                <main className="h-screen w-screen flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-slate-950 dark:to-blue-950">
                    <Outlet />
                </main>
                <Toaster />
            </ThemeProvider>
        )
    }

    if (isAIWorkspace) {
        return (
            <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
                <main className="h-screen w-screen overflow-hidden bg-muted/20 p-3 text-sm text-foreground md:p-5">
                    <Outlet />
                </main>
                <Toaster />
            </ThemeProvider>
        )
    }

    return (
        <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
            <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground text-sm">
                {/* Desktop Sidebar (Left) */}
                <Sidebar className="hidden md:flex md:w-64 shrink-0" />

                {/* Main Content Area (Right) */}
                <div className="flex flex-col flex-1 h-full min-w-0 overflow-hidden">
                    {/* Header Top-Bar */}
                    <Header onMenuClick={() => setMobileOpen(true)} />

                    {/* Content Area */}
                    <main
                        className={`flex-1 bg-muted/20 px-4 py-6 md:px-8 ${
                            isTerminalPage ? "overflow-hidden" : "overflow-y-auto"
                        }`}
                    >
                        <div className={`mx-auto w-full ${isTerminalPage ? "h-full min-h-0" : ""}`}>
                            <Outlet />
                        </div>
                        {!isTerminalPage && (
                            <footer className="mt-12 mb-6 text-foreground/40 font-light text-xs text-center">
                                &copy; 2019-{new Date().getFullYear()} {t("nezha")}{" "}
                                {settingData?.version}
                            </footer>
                        )}
                    </main>
                </div>
            </div>

            {/* Mobile Drawer Navigation */}
            <Drawer open={mobileOpen} onOpenChange={setMobileOpen}>
                <DrawerContent className="max-h-[85vh]">
                    <DrawerHeader className="text-left border-b border-border pb-3 px-6">
                        <DrawerTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                            {t("NavigateTo")}
                        </DrawerTitle>
                    </DrawerHeader>
                    <div className="overflow-y-auto pb-8">
                        <Sidebar className="border-r-0" onItemClick={() => setMobileOpen(false)} />
                    </div>
                </DrawerContent>
            </Drawer>

            <Toaster />
        </ThemeProvider>
    )
}
