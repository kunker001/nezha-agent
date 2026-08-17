import { cn } from "@/lib/utils"
import {
    Activity,
    ArrowLeftRight,
    Bell,
    Boxes,
    Clock,
    Key,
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
import { useMainStore } from "@/hooks/useMainStore"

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
            label: "Monitor",
            items: [
                { href: "/dashboard", label: t("Server"), icon: Server },
                { href: "/dashboard/service", label: t("Service"), icon: Activity },
                { href: "/dashboard/cron", label: t("Task"), icon: Clock },
                { href: "/dashboard/deploy", label: t("ServiceDeployment"), icon: Rocket },
            ],
        },
        {
            label: "Config",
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
        ...(isAdmin
            ? [
                  {
                      label: "Admin",
                      items: [
                          { href: "/dashboard/settings", label: t("Settings"), icon: Settings },
                          { href: "/dashboard/settings/user", label: t("User"), icon: Users },
                          {
                              href: "/dashboard/settings/online-user",
                              label: t("OnlineUser"),
                              icon: UserCheck,
                          },
                          { href: "/dashboard/settings/waf", label: t("WAF"), icon: Shield },
                          {
                              href: "/dashboard/settings/api-tokens",
                              label: t("ApiTokens"),
                              icon: Key,
                          },
                      ],
                  },
              ]
            : [
                  {
                      label: "Admin",
                      items: [
                          {
                              href: "/dashboard/settings/api-tokens",
                              label: t("ApiTokens"),
                              icon: Key,
                          },
                      ],
                  },
              ]),
        {
            label: "Account",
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
                "flex flex-col h-full bg-card border-r border-border select-none w-52",
                className,
            )}
        >
            {/* Logo */}
            <div className="flex items-center gap-2 px-4 h-11 border-b border-border shrink-0">
                <img className="h-4 w-4 opacity-75" src="/dashboard/logo.svg" alt="logo" />
                <span className="text-[13px] font-semibold tracking-tight text-foreground">
                    Nezha
                </span>
            </div>

            {/* Nav */}
            <nav className="flex-1 overflow-y-auto py-3">
                {groups.map((group, gi) => (
                    <div key={gi} className="mb-4">
                        <p className="px-4 mb-1 text-[10px] font-medium text-muted-foreground/50 uppercase tracking-[0.08em]">
                            {group.label}
                        </p>
                        {group.items.map((item, ii) => {
                            const active = isActive(item)
                            const Icon = item.icon
                            return (
                                <Link
                                    key={ii}
                                    to={item.href}
                                    onClick={onItemClick}
                                    className={cn(
                                        "flex items-center gap-2 mx-2 px-2 h-8 rounded-[4px] text-[13px] transition-colors duration-100",
                                        active
                                            ? "bg-secondary text-foreground font-medium"
                                            : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                                    )}
                                >
                                    <Icon
                                        className={cn(
                                            "h-[15px] w-[15px] shrink-0",
                                            active ? "opacity-90" : "opacity-50",
                                        )}
                                        strokeWidth={active ? 2.2 : 1.7}
                                    />
                                    <span className="truncate leading-none">{item.label}</span>
                                </Link>
                            )
                        })}
                    </div>
                ))}
            </nav>
        </aside>
    )
}
