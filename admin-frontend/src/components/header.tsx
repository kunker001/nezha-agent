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
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "./ui/dropdown-menu"

interface HeaderProps {
    onMenuClick?: () => void
}

const useInterval = (callback: () => void, delay?: number | null) => {
    const saved = useRef<() => void>(() => {})
    useEffect(() => { saved.current = callback })
    useEffect(() => {
        if (delay !== null) {
            const id = setInterval(() => saved.current(), delay || 0)
            return () => clearInterval(id)
        }
        return undefined
    }, [delay])
}

const PAGE_TITLES: Record<string, string> = {
    "/dashboard": "Server",
    "/dashboard/service": "Service",
    "/dashboard/cron": "Task",
    "/dashboard/deploy": "ServiceDeployment",
    "/dashboard/notification": "Notification",
    "/dashboard/alert-rule": "AlertRule",
    "/dashboard/notification-group": "NotifierGroup",
    "/dashboard/ddns": "DDNS",
    "/dashboard/nat": "NATT",
    "/dashboard/port-forward": "PortForward",
    "/dashboard/server-group": "Group",
    "/dashboard/transfer": "Transfer.Title",
    "/dashboard/profile": "Profile",
    "/dashboard/settings": "Settings",
    "/dashboard/settings/user": "User",
    "/dashboard/settings/online-user": "OnlineUser",
    "/dashboard/settings/waf": "WAF",
    "/dashboard/settings/api-tokens": "ApiTokens",
}

function Clock() {
    const [time, setTime] = useState(
        DateTime.now().setLocale("en-US").toLocaleString({ ...DateTime.TIME_SIMPLE, hour12: true }),
    )
    useInterval(() => {
        setTime(DateTime.now().setLocale("en-US").toLocaleString({ ...DateTime.TIME_SIMPLE, hour12: true }))
    }, 1000)
    return (
        <span className="font-mono text-[11px] text-muted-foreground/60 tabular-nums">
            {time}
        </span>
    )
}

export default function Header({ onMenuClick }: HeaderProps) {
    const { t } = useTranslation()
    const { logout } = useAuth()
    const profile = useMainStore((s) => s.profile)
    const isAdmin = profile?.role === 0
    const location = useLocation()
    const navigate = useNavigate()
    const [open, setOpen] = useState(false)

    const title = t(PAGE_TITLES[location.pathname] ?? "nezha")

    return (
        <header className="h-11 border-b border-border bg-card px-4 flex items-center justify-between shrink-0 select-none z-20">
            {/* Left */}
            <div className="flex items-center gap-2">
                <Button
                    variant="ghost"
                    size="icon"
                    className="md:hidden h-7 w-7 -ml-1"
                    onClick={onMenuClick}
                >
                    <Menu className="h-3.5 w-3.5" />
                </Button>
                {/* mobile logo */}
                <img
                    className="h-4 w-4 opacity-70 md:hidden"
                    src="/dashboard/logo.svg"
                    alt="logo"
                />
                <span className="text-[13px] font-semibold text-foreground tracking-tight">
                    {title}
                </span>
            </div>

            {/* Right */}
            <div className="flex items-center gap-3">
                {/* info strip – desktop only */}
                <div className="hidden md:flex items-center gap-3 text-xs pr-3 border-r border-border">
                    {profile && (
                        <span className="text-[12px] text-muted-foreground/70">
                            {profile.username}
                            {profile.login_ip && (
                                <span className="ml-2 font-mono text-[10px] text-muted-foreground/40">
                                    {profile.login_ip}
                                </span>
                            )}
                        </span>
                    )}
                    <Clock />
                </div>

                <ModeToggle />

                {profile && (
                    <DropdownMenu open={open} onOpenChange={setOpen}>
                        <DropdownMenuTrigger asChild>
                            <Avatar className="h-6 w-6 cursor-pointer ring-1 ring-border hover:ring-foreground/25 transition-all">
                                <AvatarImage
                                    src={`https://api.dicebear.com/7.x/notionists/svg?seed=${profile.username}`}
                                    alt={profile.username}
                                />
                                <AvatarFallback className="text-[9px] font-semibold bg-secondary">
                                    {profile.username.substring(0, 2).toUpperCase()}
                                </AvatarFallback>
                            </Avatar>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44 mt-1.5 text-[13px]">
                            <div className="px-2 py-2 border-b border-border mb-1">
                                <p className="text-[10px] text-muted-foreground/60 uppercase tracking-wider">Signed in as</p>
                                <p className="text-[13px] font-semibold mt-0.5 truncate">{profile.username}</p>
                            </div>
                            <DropdownMenuItem
                                className="gap-2 cursor-pointer text-[13px] h-8"
                                onClick={() => { setOpen(false); navigate("/dashboard/profile") }}
                            >
                                <User2 className="h-3.5 w-3.5 text-muted-foreground/60" />
                                {t("Profile")}
                            </DropdownMenuItem>
                            {isAdmin && (
                                <DropdownMenuItem
                                    className="gap-2 cursor-pointer text-[13px] h-8"
                                    onClick={() => { setOpen(false); navigate("/dashboard/settings") }}
                                >
                                    <Settings className="h-3.5 w-3.5 text-muted-foreground/60" />
                                    {t("Settings")}
                                </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                className="gap-2 cursor-pointer text-[13px] h-8 text-destructive focus:text-destructive focus:bg-destructive/8"
                                onClick={logout}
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
