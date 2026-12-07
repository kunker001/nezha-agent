import { Badge } from "@astryxdesign/core/Badge"
import { TopNav, TopNavHeading } from "@astryxdesign/core/TopNav"
import { ModeToggle } from "@/components/mode-toggle"
import { useAuth } from "@/hooks/useAuth"
import { useMainStore } from "@/hooks/useMainStore"
import useSetting from "@/hooks/useSetting"
import { LogOut, Server, Settings, User2 } from "lucide-react"
import { DateTime } from "luxon"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useLocation, useNavigate } from "react-router-dom"
import { Avatar, AvatarFallback } from "./ui/avatar"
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
    "/dashboard/resource-monitor": "ResourceMonitor",
    "/dashboard/disk-analysis": "DiskAnalysis",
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
    "/dashboard/settings/rejected-agent-devices": "RejectedAgentDevices",
    "/dashboard/settings/api-tokens": "ApiTokens",
    "/dashboard/settings/connectivity-log": "ConnectivityLog",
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

export default function Header(_props: HeaderProps) {
    const { t } = useTranslation()
    const { logout } = useAuth()
    const { data: settingData } = useSetting()
    const profile = useMainStore((s) => s.profile)
    const isAdmin = profile?.role === 0
    const location = useLocation()
    const navigate = useNavigate()
    const [open, setOpen] = useState(false)

    const title = t(PAGE_TITLES[location.pathname] ?? "nezha")
    const siteName = settingData?.config?.site_name || t("nezha")
    const avatarInitial = (profile?.username?.trim()?.charAt(0) || "U").toUpperCase()

    return (
        <TopNav
            label={siteName}
            heading={
                <TopNavHeading
                    heading={siteName}
                    logo={
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
                            <Server className="h-3.5 w-3.5" />
                        </span>
                    }
                />
            }
            startContent={
                <div className="hidden items-center gap-2 md:flex">
                    <Separator orientation="vertical" className="h-4" />
                    <Badge label={title} />
                </div>
            }
            endContent={
                <div className="flex items-center gap-1.5">
                    {profile && (
                        <div className="mr-1 hidden items-center gap-2 text-xs text-muted-foreground lg:flex">
                            <span className="max-w-[10rem] truncate font-medium text-foreground">
                                {profile.username}
                            </span>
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
                                        <AvatarFallback className="bg-primary text-primary-foreground text-xs font-semibold">
                                            {avatarInitial}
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
            }
        />
    )
}
