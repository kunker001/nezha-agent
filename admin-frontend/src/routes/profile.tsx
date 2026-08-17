import { Oauth2RequestType, getOauth2RedirectURL, unbindOauth2 } from "@/api/oauth2"
import { getProfile } from "@/api/user"
import { ProfileCard } from "@/components/profile"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { useMainStore } from "@/hooks/useMainStore"
import { useServer } from "@/hooks/useServer"
import useSetting from "@/hooks/useSetting"
import { Boxes, Server } from "lucide-react"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

export default function ProfilePage() {
    const { t } = useTranslation()
    const { profile, setProfile } = useMainStore()
    const { servers, serverGroups } = useServer()
    const { data: settingData } = useSetting()

    useEffect(() => {
        const oauth2 = new URLSearchParams(window.location.search).get("oauth2")
        if (oauth2) {
            getProfile().then(setProfile)
            window.history.replaceState({}, document.title, window.location.pathname)
        }
    }, [setProfile])

    const bindO2 = async (provider: string) => {
        try {
            const r = await getOauth2RedirectURL(provider, Oauth2RequestType.BIND)
            window.location.assign(r.redirect!)
        } catch (e: any) {
            toast.error(e.message)
        }
    }

    const unbindO2 = async (provider: string) => {
        try {
            await unbindOauth2(provider)
            setProfile(await getProfile())
        } catch (e: any) {
            toast.error(e.message)
        }
    }

    if (!profile) return null

    const providers = settingData?.config?.oauth2_providers ?? []

    return (
        <div className="max-w-2xl space-y-6">
            {/* Identity */}
            <div className="border border-border rounded-md bg-card overflow-hidden">
                <div className="px-5 py-4 border-b border-border">
                    <h2 className="text-[13px] font-semibold">{t("Profile")}</h2>
                </div>
                <div className="px-5 py-5 flex items-center gap-5">
                    <Avatar className="h-14 w-14 shrink-0 rounded-md ring-1 ring-border">
                        <AvatarImage
                            src={`https://api.dicebear.com/7.x/notionists/svg?seed=${profile.username}`}
                            alt={profile.username}
                        />
                        <AvatarFallback className="text-sm font-semibold bg-secondary rounded-md">
                            {profile.username.substring(0, 2).toUpperCase()}
                        </AvatarFallback>
                    </Avatar>
                    <div className="space-y-1 min-w-0">
                        <p className="text-[15px] font-semibold leading-none">{profile.username}</p>
                        {profile.login_ip && (
                            <p className="text-[12px] text-muted-foreground font-mono">
                                {profile.login_ip}
                            </p>
                        )}
                    </div>
                </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 gap-3">
                {[
                    { label: "Servers", value: servers?.length ?? 0, icon: Server },
                    { label: "Groups", value: serverGroups?.length ?? 0, icon: Boxes },
                ].map(({ label, value, icon: Icon }) => (
                    <div
                        key={label}
                        className="border border-border rounded-md bg-card px-5 py-4"
                    >
                        <div className="flex items-center gap-1.5 text-muted-foreground mb-2">
                            <Icon className="h-3.5 w-3.5" />
                            <span className="text-[11px] uppercase tracking-wider font-medium">
                                {label}
                            </span>
                        </div>
                        <p className="text-2xl font-bold tracking-tight">{value}</p>
                    </div>
                ))}
            </div>

            {/* Edit profile */}
            <div className="border border-border rounded-md bg-card overflow-hidden">
                <div className="px-5 py-4 border-b border-border">
                    <h2 className="text-[13px] font-semibold">{t("UpdateProfile")}</h2>
                </div>
                <div className="px-5 py-5">
                    <ProfileCard className="w-full" />
                </div>
            </div>

            {/* OAuth2 */}
            {providers.length > 0 && (
                <div className="border border-border rounded-md bg-card overflow-hidden">
                    <div className="px-5 py-4 border-b border-border">
                        <h2 className="text-[13px] font-semibold">OAuth2 Bindings</h2>
                    </div>
                    <div className="divide-y divide-border">
                        {providers.map((provider: string) => {
                            const bound = profile.oauth2_bind?.[provider.toLowerCase()]
                            return (
                                <div
                                    key={provider}
                                    className="px-5 py-3.5 flex items-center justify-between"
                                >
                                    <div className="flex items-center gap-3">
                                        <span className="text-[13px] font-medium">{provider}</span>
                                        {bound && (
                                            <span className="text-[11px] text-muted-foreground font-mono bg-secondary px-2 py-0.5 rounded">
                                                {bound}
                                            </span>
                                        )}
                                    </div>
                                    {bound ? (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            className="h-7 text-[12px] text-destructive hover:text-destructive border-destructive/30 hover:bg-destructive/5"
                                            onClick={() => unbindO2(provider)}
                                        >
                                            Unbind
                                        </Button>
                                    ) : (
                                        <Button
                                            size="sm"
                                            className="h-7 text-[12px]"
                                            onClick={() => bindO2(provider)}
                                        >
                                            Bind
                                        </Button>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                </div>
            )}
        </div>
    )
}
