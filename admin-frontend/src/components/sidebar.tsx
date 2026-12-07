import { SideNav, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav"
import { useMainStore } from "@/hooks/useMainStore"
import {
    Activity,
    ArrowLeftRight,
    Bell,
    Boxes,
    Clock,
    Cpu,
    HardDrive,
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
import { useLocation } from "react-router-dom"

interface SidebarProps {
    className?: string
    onItemClick?: () => void
}

export function Sidebar({ onItemClick }: SidebarProps) {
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
                { href: "/dashboard/resource-monitor", label: t("ResourceMonitor"), icon: Cpu },
                { href: "/dashboard/disk-analysis", label: t("DiskAnalysis"), icon: HardDrive },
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
        <SideNav
            aria-label={t("nezha")}
            collapsible
            resizable={{
                defaultWidth: 244,
                minWidth: 200,
                maxWidth: 340,
                autoSaveId: "nezha-astryx-sidenav",
            }}
        >
            {groups.map((group, gi) => (
                <SideNavSection key={gi} title={group.label}>
                    {group.items.map((item, ii) => {
                        const Icon = item.icon
                        return (
                            <SideNavItem
                                key={ii}
                                label={item.label}
                                href={item.href}
                                icon={<Icon className="h-4 w-4" />}
                                isSelected={isActive(item)}
                                onClick={onItemClick}
                            />
                        )
                    })}
                </SideNavSection>
            ))}
        </SideNav>
    )
}
