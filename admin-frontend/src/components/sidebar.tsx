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
            {/* Sidebar Logo / Header */}
            <div className="flex items-center gap-3 px-6 h-16 border-b border-border shrink-0">
                <img
                    className="h-8 w-8 transition-transform hover:rotate-12 duration-300"
                    src="/dashboard/logo.svg"
                    alt="logo"
                />
                <span className="font-bold text-base tracking-wider bg-gradient-to-r from-primary to-blue-500 bg-clip-text text-transparent">
                    {t("nezha")}
                </span>
            </div>

            {/* Sidebar Menu Links */}
            <div className="flex-1 overflow-y-auto px-4 py-6 space-y-6 scrollbar-thin">
                {menuGroups.map((group, groupIdx) => (
                    <div key={groupIdx} className="space-y-2">
                        <h2 className="px-3 text-xs font-semibold text-muted-foreground/75 uppercase tracking-wider">
                            {group.title}
                        </h2>
                        <ul className="space-y-1">
                            {group.items.map((item, itemIdx) => {
                                const Icon = item.icon
                                return (
                                    <li key={itemIdx}>
                                        <Link
                                            to={item.href}
                                            onClick={onItemClick}
                                            className={cn(
                                                "group flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all duration-200 relative overflow-hidden",
                                                item.active
                                                    ? "bg-secondary text-primary font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                                                    : "text-muted-foreground hover:bg-secondary/40 hover:text-foreground",
                                            )}
                                        >
                                            {/* Active state indicator line on the left */}
                                            {item.active && (
                                                <span className="absolute left-0 top-0 bottom-0 w-1 bg-primary rounded-r" />
                                            )}
                                            <Icon
                                                className={cn(
                                                    "h-4 w-4 shrink-0 transition-transform duration-200 group-hover:scale-110",
                                                    item.active
                                                        ? "text-primary"
                                                        : "text-muted-foreground/70 group-hover:text-foreground",
                                                )}
                                            />
                                            <span className="truncate">{item.label}</span>
                                        </Link>
                                    </li>
                                )
                            })}
                        </ul>
                    </div>
                ))}
            </div>
        </aside>
    )
}
