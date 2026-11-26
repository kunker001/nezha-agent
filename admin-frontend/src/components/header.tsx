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
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "./ui/dropdown-menu"
import { Separator } from "./ui/separator"

interface HeaderProps {
    onMenuClick?: () => void
}

const useInterval = (callback: () => void, delay?: number | null) => {
    const saved = useRef<() => void>(() => {})
    useEffect(() => {
        saved.current = callback
    })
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
    "/dashboard/capture": "PacketCapture",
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
        setTime(
            DateTime.now()
                .setLocale("en-US")
                .toLocaleString({ ...DateTime.TIME_SIMPLE, hour12: true }),
        )
    }, 1000)
    return <span className="hidden font-mono text-xs text-muted-foreground sm:inline">{time}</span>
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
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/60">
            <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                onClick={onMenuClick}
                aria-label="Open menu"
            >
                <Menu className="h-4 w-4" />
            </Button>

            <div className="flex min-w-0 flex-1 items-center gap-2">
                <img className="h-4 w-4 md:hidden" src="/dashboard/logo.svg" alt="logo" />
                <h1 className="truncate text-sm font-semibold tracking-tight">{title}</h1>
            </div>

            <div className="flex items-center gap-1.5">
                {profile && (
                    <div className="mr-1 hidden items-center gap-2 text-xs text-muted-foreground md:flex">
                        <span className="max-w-[10rem] truncate">{profile.username}</span>
                        {profile.login_ip && (
                            <>
                                <Separator orientation="vertical" className="h-4" />
                                <span className="font-mono text-[11px]">{profile.login_ip}</span>
                            </>
                        )}
                        <Separator orientation="vertical" className="h-4" />
                        <Clock />
                    </div>
                )}

                <ModeToggle />

                {profile && (
                    <DropdownMenu open={open} onOpenChange={setOpen}>
                        <DropdownMenuTrigger asChild>
                            <Button variant="ghost" className="relative h-8 w-8 rounded-full p-0">
                                <Avatar className="h-8 w-8">
                                    <AvatarImage
                                        src={`https://api.dicebear.com/7.x/notionists/svg?seed=${profile.username}`}
                                        alt={profile.username}
                                    />
                                    <AvatarFallback className="text-xs">
                                        {profile.username.substring(0, 2).toUpperCase()}
                                    </AvatarFallback>
                                </Avatar>
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent className="w-56" align="end" forceMount>
                            <DropdownMenuLabel className="font-normal">
                                <div className="flex flex-col space-y-1">
                                    <p className="text-sm font-medium leading-none">
                                        {profile.username}
                                    </p>
                                    {profile.login_ip && (
                                        <p className="text-xs leading-none text-muted-foreground font-mono">
                                            {profile.login_ip}
                                        </p>
                                    )}
                                </div>
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                                onClick={() => {
                                    setOpen(false)
                                    navigate("/dashboard/profile")
                                }}
                            >
                                <User2 />
                                {t("Profile")}
                            </DropdownMenuItem>
                            {isAdmin && (
                                <DropdownMenuItem
                                    onClick={() => {
                                        setOpen(false)
                                        navigate("/dashboard/settings")
                                    }}
                                >
                                    <Settings />
                                    {t("Settings")}
                                </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={logout}>
                                <LogOut />
                                {t("Logout")}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
        </header>
    )
}
