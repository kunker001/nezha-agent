import { useMainStore } from "@/hooks/useMainStore"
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

interface SidebarProps {
    className?: string
    onItemClick?: () => void
}

export function Sidebar({ className, onItemClick }: SidebarProps) {
    const { t } = useTranslation()
    const location = useLocation()
    const profile = useMainStore((store) => store.profile)
    const isAdmin = profile?.role === 0

    const menuGroups = [
        {
            title: t("nezha") + " CMS",
            items: [
                {
                    href: "/dashboard",
                    label: t("Server"),
                    icon: Server,
                    active: location.pathname === "/dashboard",
                },
                {
                    href: "/dashboard/service",
                    label: t("Service"),
                    icon: Activity,
                    active: location.pathname === "/dashboard/service",
                },
                {
                    href: "/dashboard/cron",
                    label: t("Task"),
                    icon: Clock,
                    active: location.pathname === "/dashboard/cron",
                },
                {
                    href: "/dashboard/deploy",
                    label: t("ServiceDeployment"),
                    icon: Rocket,
                    active: location.pathname === "/dashboard/deploy",
                },
            ],
        },
        {
            title: t("Config"),
            items: [
                {
                    href: "/dashboard/notification",
                    label: t("Notification"),
                    icon: Bell,
                    active:
                        location.pathname === "/dashboard/notification" ||
                        location.pathname === "/dashboard/alert-rule" ||
                        location.pathname === "/dashboard/notification-group",
                },
                {
                    href: "/dashboard/server-group",
                    label: t("Group"),
                    icon: Boxes,
                    active: location.pathname === "/dashboard/server-group",
                },
                {
                    href: "/dashboard/port-forward",
                    label: t("PortForward"),
                    icon: ArrowLeftRight,
                    active: location.pathname === "/dashboard/port-forward",
                },
            ],
        },
        ...(isAdmin
            ? [
                  {
                      title: t("Settings"),
                      items: [
                          {
                              href: "/dashboard/settings",
                              label: t("Settings"),
                              icon: Settings,
                              active: location.pathname === "/dashboard/settings",
                          },
                          {
                              href: "/dashboard/settings/user",
                              label: t("User"),
                              icon: Users,
                              active: location.pathname === "/dashboard/settings/user",
                          },
                          {
                              href: "/dashboard/settings/online-user",
                              label: t("OnlineUser"),
                              icon: UserCheck,
                              active: location.pathname === "/dashboard/settings/online-user",
                          },
                          {
                              href: "/dashboard/settings/waf",
                              label: t("WAF"),
                              icon: Shield,
                              active: location.pathname === "/dashboard/settings/waf",
                          },
                          {
                              href: "/dashboard/settings/api-tokens",
                              label: t("ApiTokens"),
                              icon: Key,
                              active: location.pathname === "/dashboard/settings/api-tokens",
                          },
                      ],
                  },
              ]
            : [
                  {
                      title: t("Settings"),
                      items: [
                          {
                              href: "/dashboard/settings/api-tokens",
                              label: t("ApiTokens"),
                              icon: Key,
                              active: location.pathname === "/dashboard/settings/api-tokens",
                          },
                      ],
                  },
              ]),
        {
            title: t("Profile"),
            items: [
                {
                    href: "/dashboard/profile",
                    label: t("Profile"),
                    icon: UserCircle,
                    active: location.pathname === "/dashboard/profile",
                },
            ],
        },
    ]

    return (
        <aside
            className={cn(
                "flex flex-col h-full bg-card border-r border-border select-none",
                className,
            )}
        >
            {/* Logo */}
            <div className="flex items-center gap-2.5 px-5 h-14 border-b border-border shrink-0">
                <img
                    className="h-5 w-5 opacity-80"
                    src="/dashboard/logo.svg"
                    alt="logo"
                />
                <span className="font-semibold text-sm tracking-tight text-foreground">
                    {t("nezha")}
                </span>
            </div>

            {/* Nav */}
            <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
                {menuGroups.map((group, groupIdx) => (
                    <div key={groupIdx} className="space-y-0.5">
                        <p className="px-2 mb-1.5 text-[10px] font-medium text-muted-foreground/60 uppercase tracking-widest">
                            {group.title}
                        </p>
                        {group.items.map((item, itemIdx) => {
                            const Icon = item.icon
                            return (
                                <Link
                                    key={itemIdx}
                                    to={item.href}
                                    onClick={onItemClick}
                                    className={cn(
                                        "flex items-center gap-2.5 px-2 py-1.5 rounded-md text-sm transition-colors duration-150",
                                        item.active
                                            ? "bg-secondary text-foreground font-medium"
                                            : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
                                    )}
                                >
                                    <Icon
                                        className={cn(
                                            "h-4 w-4 shrink-0",
                                            item.active
                                                ? "text-foreground"
                                                : "text-muted-foreground/70",
                                        )}
                                        strokeWidth={item.active ? 2 : 1.5}
                                    />
                                    <span className="truncate">{item.label}</span>
                                </Link>
                            )
                        })}
                    </div>
                ))}
            </div>
        </aside>
    )
}
