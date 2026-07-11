import { ModeToggle } from "@/components/mode-toggle"
import { useAuth } from "@/hooks/useAuth"
import { useMainStore } from "@/hooks/useMainStore"
import { LogOut, Menu, Settings, User2 } from "lucide-react"
import { DateTime } from "luxon"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router-dom"

import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar"
import { Button } from "./ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from "./ui/dropdown-menu"

interface HeaderProps {
    onMenuClick?: () => void
}

export default function Header({ onMenuClick }: HeaderProps) {
    const { t } = useTranslation()
    const { logout } = useAuth()
    const profile = useMainStore((store) => store.profile)
    const isAdmin = profile?.role === 0

    const location = useLocation()
    const [dropdownOpen, setDropdownOpen] = useState(false)
    const navigate = useNavigate()

    // @ts-expect-error DisableAnimatedMan is a global variable
    const disableAnimatedMan = window.DisableAnimatedMan as boolean

    const getPageTitle = () => {
        const path = location.pathname
        if (path === "/dashboard") return t("Server")
        if (path === "/dashboard/service") return t("Service")
        if (path === "/dashboard/cron") return t("Task")
        if (path === "/dashboard/notification") return t("Notification")
        if (path === "/dashboard/alert-rule") return t("AlertRule")
        if (path === "/dashboard/notification-group") return t("NotifierGroup")
        if (path === "/dashboard/ddns") return t("DDNS")
        if (path === "/dashboard/nat") return t("NATT")
        if (path === "/dashboard/port-forward") return t("PortForward")
        if (path === "/dashboard/server-group") return t("Group")
        if (path === "/dashboard/transfer") return t("Transfer.Title")
        if (path === "/dashboard/profile") return t("Profile")
        if (path === "/dashboard/settings") return t("Settings")
        if (path === "/dashboard/settings/user") return t("User")
        if (path === "/dashboard/settings/online-user") return t("OnlineUser")
        if (path === "/dashboard/settings/waf") return t("WAF")
        if (path === "/dashboard/settings/api-tokens") return t("ApiTokens")
        return t("nezha")
    }

    return (
        <header className="h-16 border-b border-border bg-card px-6 flex items-center justify-between shrink-0 select-none relative z-20">


            {/* Left Side: Mobile Menu Button & Title */}
            <div className="flex items-center gap-3">
                <Button
                    variant="ghost"
                    size="icon"
                    className="md:hidden -ml-2"
                    onClick={onMenuClick}
                    aria-label="Open menu"
                >
                    <Menu className="h-5 w-5" />
                </Button>
                <div className="flex items-center gap-2">
                    <span className="md:hidden">
                        <img className="h-7 w-7" src="/dashboard/logo.svg" alt="logo" />
                    </span>
                    <h1 className="text-base font-semibold text-foreground tracking-tight">
                        {getPageTitle()}
                    </h1>
                </div>
            </div>

            {/* Right Side: Overview, BackToHome, Theme Toggle, Profile */}
            <div className="flex items-center gap-3">
                <Overview />

                <div className="flex items-center gap-2">
                    <ModeToggle />

                    {profile && (
                        <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
                            <DropdownMenuTrigger asChild>
                                <Avatar className="h-8 w-8 cursor-pointer ring-2 ring-primary/20 hover:ring-primary/50 transition-all">
                                    <AvatarImage
                                        src={
                                            "https://api.dicebear.com/7.x/notionists/svg?seed=" +
                                            profile.username
                                        }
                                        alt={profile.username}
                                    />
                                    <AvatarFallback>{profile.username.substring(0, 2).toUpperCase()}</AvatarFallback>
                                </Avatar>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52 mt-1">
                                <DropdownMenuLabel className="break-all font-medium">
                                    <div className="text-xs text-muted-foreground">{t("Username")}</div>
                                    <div className="text-sm font-semibold text-foreground mt-0.5">{profile.username}</div>
                                </DropdownMenuLabel>
                                <DropdownMenuSeparator />
                                <DropdownMenuGroup>
                                    <DropdownMenuItem
                                        onClick={() => {
                                            setDropdownOpen(false)
                                            navigate("/dashboard/profile")
                                        }}
                                        className="cursor-pointer"
                                    >
                                        <User2 className="mr-2 h-4 w-4 text-muted-foreground" />
                                        {t("Profile")}
                                    </DropdownMenuItem>
                                    {isAdmin && (
                                        <DropdownMenuItem
                                            onClick={() => {
                                                setDropdownOpen(false)
                                                navigate("/dashboard/settings")
                                            }}
                                            className="cursor-pointer"
                                        >
                                            <Settings className="mr-2 h-4 w-4 text-muted-foreground" />
                                            {t("Settings")}
                                        </DropdownMenuItem>
                                    )}
                                </DropdownMenuGroup>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={logout} className="cursor-pointer text-destructive focus:text-destructive focus:bg-destructive/10">
                                    <LogOut className="mr-2 h-4 w-4" />
                                    {t("Logout")}
                                    <DropdownMenuShortcut className="text-[10px] opacity-60">⇧⌘Q</DropdownMenuShortcut>
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </div>
        </header>
    )
}

// https://github.com/streamich/react-use/blob/master/src/useInterval.ts
const useInterval = (callback: () => void, delay?: number | null) => {
    const savedCallback = useRef<() => void>(() => {})
    useEffect(() => {
        savedCallback.current = callback
    })
    useEffect(() => {
        if (delay !== null) {
            const interval = setInterval(() => savedCallback.current(), delay || 0)
            return () => clearInterval(interval)
        }
        return undefined
    }, [delay])
}

function Overview() {
    const { t } = useTranslation()
    const profile = useMainStore((store) => store.profile)
    const timeOption = { ...DateTime.TIME_SIMPLE, hour12: true }
    const [timeString, setTimeString] = useState(
        DateTime.now().setLocale("en-US").toLocaleString(timeOption),
    )
    useInterval(() => {
        setTimeString(DateTime.now().setLocale("en-US").toLocaleString(timeOption))
    }, 1000)

    return (
        <section className="hidden md:flex items-center gap-4 text-sm font-medium border-r pr-4 border-border mr-1 h-8">
            {profile ? (
                <div className="flex items-center gap-1.5">
                    <span className="text-muted-foreground">👋 Hi,</span>
                    <span className="font-semibold text-foreground">{profile.username}</span>
                    {profile.login_ip && (
                        <span className="text-xs text-muted-foreground font-normal bg-secondary/80 px-2 py-0.5 rounded border border-border/30">
                            {profile.login_ip}
                        </span>
                    )}
                </div>
            ) : (
                <p className="text-sm font-semibold">{t("LoginFirst")}</p>
            )}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="font-light">{t("CurrentTime")}:</span>
                <span className="font-mono font-semibold text-foreground bg-secondary/40 px-2 py-1 rounded border border-border/20">{timeString}</span>
            </div>
        </section>
    )
}
