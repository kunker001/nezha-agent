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
        <header className="h-14 border-b border-border bg-card px-5 flex items-center justify-between shrink-0 select-none relative z-20">

            {/* Left */}
            <div className="flex items-center gap-3">
                <Button
                    variant="ghost"
                    size="icon"
                    className="md:hidden -ml-1 h-8 w-8"
                    onClick={onMenuClick}
                    aria-label="Open menu"
                >
                    <Menu className="h-4 w-4" />
                </Button>
                <div className="flex items-center gap-2">
                    <span className="md:hidden">
                        <img className="h-5 w-5 opacity-80" src="/dashboard/logo.svg" alt="logo" />
                    </span>
                    <h1 className="text-sm font-semibold text-foreground tracking-tight">
                        {getPageTitle()}
                    </h1>
                </div>
            </div>

            {/* Right */}
            <div className="flex items-center gap-2">
                <Overview />
                <ModeToggle />

                {profile && (
                    <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
                        <DropdownMenuTrigger asChild>
                            <Avatar className="h-7 w-7 cursor-pointer ring-1 ring-border hover:ring-foreground/30 transition-all duration-150">
                                <AvatarImage
                                    src={
                                        "https://api.dicebear.com/7.x/notionists/svg?seed=" +
                                        profile.username
                                    }
                                    alt={profile.username}
                                />
                                <AvatarFallback className="text-[10px] font-semibold bg-secondary text-foreground">
                                    {profile.username.substring(0, 2).toUpperCase()}
                                </AvatarFallback>
                            </Avatar>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48 mt-1">
                            <DropdownMenuLabel className="py-2">
                                <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{t("Username")}</div>
                                <div className="text-sm font-semibold text-foreground mt-0.5 truncate">{profile.username}</div>
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuGroup>
                                <DropdownMenuItem
                                    onClick={() => {
                                        setDropdownOpen(false)
                                        navigate("/dashboard/profile")
                                    }}
                                    className="cursor-pointer text-sm gap-2"
                                >
                                    <User2 className="h-3.5 w-3.5 text-muted-foreground" />
                                    {t("Profile")}
                                </DropdownMenuItem>
                                {isAdmin && (
                                    <DropdownMenuItem
                                        onClick={() => {
                                            setDropdownOpen(false)
                                            navigate("/dashboard/settings")
                                        }}
                                        className="cursor-pointer text-sm gap-2"
                                    >
                                        <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                                        {t("Settings")}
                                    </DropdownMenuItem>
                                )}
                            </DropdownMenuGroup>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                onClick={logout}
                                className="cursor-pointer text-sm gap-2 text-destructive focus:text-destructive focus:bg-destructive/8"
                            >
                                <LogOut className="h-3.5 w-3.5" />
                                {t("Logout")}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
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
        <section className="hidden md:flex items-center gap-3 text-xs border-r border-border pr-3 mr-1">
            {profile ? (
                <span className="text-muted-foreground">
                    {profile.username}
                    {profile.login_ip && (
                        <span className="ml-1.5 font-mono text-[10px] text-muted-foreground/60">
                            {profile.login_ip}
                        </span>
                    )}
                </span>
            ) : (
                <span className="text-muted-foreground text-xs">{t("LoginFirst")}</span>
            )}
            <span className="font-mono text-[11px] text-muted-foreground/70 tabular-nums">
                {timeString}
            </span>
        </section>
    )
}
