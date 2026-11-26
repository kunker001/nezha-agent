import { useMainStore } from "@/hooks/useMainStore"
import { cn } from "@/lib/utils"
import {
    Activity,
    ArrowLeftRight,
    Bell,
    Boxes,
    Clock,
    Key,
    Radar,
    Rocket,
    Server,
    Settings,
    Shield,
    UserCheck,
    UserCircle,
    Users,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Link, useLocation } from "react-router-dom"
import { buttonVariants } from "./ui/button"
import { ScrollArea } from "./ui/scroll-area"
import { Separator } from "./ui/separator"

interface SidebarProps {
    className?: string
    onItemClick?: () => void
}

export function Sidebar({ className, onItemClick }: SidebarProps) {
    const { t } = useTranslation()
    const location = useLocation()
    const profile = useMainStore((s) => s.profile)
    const isAdmin = profile?.role === 0

    const groups = [
        {
            label: t("nezha"),
            items: [
                { href: "/dashboard", label: t("Server"), icon: Server },
                { href: "/dashboard/service", label: t("Service"), icon: Activity },
                { href: "/dashboard/cron", label: t("Task"), icon: Clock },
                { href: "/dashboard/deploy", label: t("ServiceDeployment"), icon: Rocket },
                { href: "/dashboard/capture", label: t("PacketCapture"), icon: Radar },
            ],
        },
        {
            label: t("Config"),
            items: [
                {
                    href: "/dashboard/notification",
                    label: t("Notification"),
                    icon: Bell,
                    matches: [
                        "/dashboard/notification",
                        "/dashboard/alert-rule",
                        "/dashboard/notification-group",
                    ],
                },
                { href: "/dashboard/server-group", label: t("Group"), icon: Boxes },
                { href: "/dashboard/port-forward", label: t("PortForward"), icon: ArrowLeftRight },
            ],
        },
        {
            label: t("Settings"),
            items: isAdmin
                ? [
                      { href: "/dashboard/settings", label: t("Settings"), icon: Settings },
                      { href: "/dashboard/settings/user", label: t("User"), icon: Users },
                      {
                          href: "/dashboard/settings/online-user",
                          label: t("OnlineUser"),
                          icon: UserCheck,
                      },
                      { href: "/dashboard/settings/waf", label: t("WAF"), icon: Shield },
                      {
                          href: "/dashboard/settings/rejected-agent-devices",
                          label: t("RejectedAgentDevices"),
                          icon: Shield,
                      },
                      {
                          href: "/dashboard/settings/api-tokens",
                          label: t("ApiTokens"),
                          icon: Key,
                      },
                  ]
                : [
                      {
                          href: "/dashboard/settings/api-tokens",
                          label: t("ApiTokens"),
                          icon: Key,
                      },
                  ],
        },
        {
            label: t("Profile"),
            items: [{ href: "/dashboard/profile", label: t("Profile"), icon: UserCircle }],
        },
    ]

    const isActive = (item: { href: string; matches?: string[] }) => {
        if (item.matches) return item.matches.includes(location.pathname)
        return location.pathname === item.href
    }

    return (
        <aside
            className={cn(
                "flex h-full w-64 flex-col border-r bg-sidebar text-sidebar-foreground",
                className,
            )}
        >
            <div className="flex h-14 items-center gap-2 border-b px-4">
                <img className="h-5 w-5" src="/dashboard/logo.svg" alt="logo" />
                <div className="flex flex-col leading-none">
                    <span className="text-sm font-semibold tracking-tight">{t("nezha")}</span>
                    <span className="text-[11px] text-muted-foreground">Dashboard</span>
                </div>
            </div>

            <ScrollArea className="flex-1 px-3 py-3">
                <nav className="flex flex-col gap-4">
                    {groups.map((group, gi) => (
                        <div key={gi} className="flex flex-col gap-1">
                            <p className="px-2 text-xs font-medium text-muted-foreground">
                                {group.label}
                            </p>
                            <div className="flex flex-col gap-0.5">
                                {group.items.map((item, ii) => {
                                    const active = isActive(item)
                                    const Icon = item.icon
                                    return (
                                        <Link
                                            key={ii}
                                            to={item.href}
                                            onClick={onItemClick}
                                            className={cn(
                                                buttonVariants({
                                                    variant: active ? "secondary" : "ghost",
                                                    size: "sm",
                                                }),
                                                "justify-start gap-2 px-2",
                                                active
                                                    ? "bg-sidebar-accent text-sidebar-accent-foreground"
                                                    : "text-sidebar-foreground/80",
                                            )}
                                        >
                                            <Icon className="h-4 w-4 shrink-0" />
                                            <span className="truncate">{item.label}</span>
                                        </Link>
                                    )
                                })}
                            </div>
                            {gi < groups.length - 1 && <Separator className="mt-3" />}
                        </div>
                    ))}
                </nav>
            </ScrollArea>
        </aside>
    )
}
