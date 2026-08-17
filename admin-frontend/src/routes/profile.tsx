import { Oauth2RequestType, getOauth2RedirectURL, unbindOauth2 } from "@/api/oauth2"
import { getProfile } from "@/api/user"
import { ProfileCard } from "@/components/profile"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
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
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
            <Card>
                <CardHeader className="flex-row items-center gap-4 space-y-0">
                    <Avatar className="h-16 w-16 rounded-lg">
                        <AvatarImage
                            src={`https://api.dicebear.com/7.x/notionists/svg?seed=${profile.username}`}
                            alt={profile.username}
                        />
                        <AvatarFallback className="rounded-lg text-base">
                            {profile.username.substring(0, 2).toUpperCase()}
                        </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 space-y-1">
                        <CardTitle className="truncate text-xl">{profile.username}</CardTitle>
                        <CardDescription className="font-mono">
                            {profile.login_ip || "—"}
                        </CardDescription>
                    </div>
                </CardHeader>
            </Card>

            <div className="grid gap-4 sm:grid-cols-2">
                <Card>
                    <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                        <CardDescription className="flex items-center gap-1.5">
                            <Server className="h-3.5 w-3.5" />
                            Servers
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">{servers?.length ?? 0}</div>
                    </CardContent>
                </Card>
                <Card>
                    <CardHeader className="flex-row items-center justify-between space-y-0 pb-2">
                        <CardDescription className="flex items-center gap-1.5">
                            <Boxes className="h-3.5 w-3.5" />
                            Groups
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="text-2xl font-bold">{serverGroups?.length ?? 0}</div>
                    </CardContent>
                </Card>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle>{t("UpdateProfile")}</CardTitle>
                    <CardDescription>Update account credentials</CardDescription>
                </CardHeader>
                <CardContent>
                    <ProfileCard className="w-full" />
                </CardContent>
            </Card>

            {providers.length > 0 && (
                <Card>
                    <CardHeader>
                        <CardTitle>OAuth2 Bindings</CardTitle>
                        <CardDescription>Connect external identity providers</CardDescription>
                    </CardHeader>
                    <CardContent className="grid gap-0">
                        {providers.map((provider: string, index: number) => {
                            const bound = profile.oauth2_bind?.[provider.toLowerCase()]
                            return (
                                <div key={provider}>
                                    {index > 0 && <Separator className="my-3" />}
                                    <div className="flex items-center justify-between gap-3">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span className="text-sm font-medium">{provider}</span>
                                            {bound && (
                                                <Badge variant="secondary" className="font-mono">
                                                    {bound}
                                                </Badge>
                                            )}
                                        </div>
                                        {bound ? (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => unbindO2(provider)}
                                            >
                                                Unbind
                                            </Button>
                                        ) : (
                                            <Button size="sm" onClick={() => bindO2(provider)}>
                                                Bind
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            )
                        })}
                    </CardContent>
                </Card>
            )}
        </div>
    )
}
