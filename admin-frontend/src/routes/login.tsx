import { Oauth2RequestType, getOauth2RedirectURL } from "@/api/oauth2"
import { Button } from "@/components/ui/button"
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from "@/components/ui/form"
import { GitHubIcon } from "@/components/ui/icon"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/useAuth"
import useSetting from "@/hooks/useSetting"
import { zodResolver } from "@hookform/resolvers/zod"
import i18next from "i18next"
import { useEffect } from "react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

const formSchema = z.object({
    username: z.string().min(2, {
        message: i18next.t("Results.UsernameMin", { number: 2 }),
    }),
    password: z.string().min(1, {
        message: i18next.t("Results.PasswordRequired"),
    }),
})

function Login() {
    const { login, loginOauth2 } = useAuth()
    const { data: settingData } = useSetting()
    const { t } = useTranslation()

    useEffect(() => {
        const oauth2 = new URLSearchParams(window.location.search).get("oauth2")
        if (oauth2) loginOauth2()
    }, [loginOauth2])

    const form = useForm<z.infer<typeof formSchema>>({
        resolver: zodResolver(formSchema),
        defaultValues: { username: "", password: "" },
    })

    function onSubmit(values: z.infer<typeof formSchema>) {
        login(values.username, values.password)
    }

    async function loginWith(provider: string) {
        try {
            const r = await getOauth2RedirectURL(provider, Oauth2RequestType.LOGIN)
            window.location.assign(r.redirect!)
        } catch (e: any) {
            toast.error(e.message)
        }
    }

    const siteName = settingData?.config?.site_name || "Nezha"
    const providers = settingData?.config?.oauth2_providers ?? []

    return (
        <div className="w-full max-w-[340px] mx-4">
            {/* Brand */}
            <div className="flex flex-col items-center mb-10 gap-2.5">
                <img className="h-7 w-7 opacity-80" src="/dashboard/logo.svg" alt="logo" />
                <div className="text-center">
                    <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
                        {siteName}
                    </h1>
                    <p className="text-[12px] text-muted-foreground mt-0.5">
                        Sign in to continue
                    </p>
                </div>
            </div>

            {/* Form card */}
            <div className="border border-border rounded-md bg-card p-5">
                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3.5">
                        <FormField
                            control={form.control}
                            name="username"
                            render={({ field }) => (
                                <FormItem className="space-y-1">
                                    <FormLabel className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                                        {t("Username")}
                                    </FormLabel>
                                    <FormControl>
                                        <Input
                                            placeholder="admin"
                                            autoComplete="username"
                                            className="h-8 text-[13px] rounded-[4px]"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage className="text-[11px]" />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="password"
                            render={({ field }) => (
                                <FormItem className="space-y-1">
                                    <FormLabel className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                                        {t("Password")}
                                    </FormLabel>
                                    <FormControl>
                                        <Input
                                            type="password"
                                            placeholder="••••••••"
                                            autoComplete="current-password"
                                            className="h-8 text-[13px] rounded-[4px]"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage className="text-[11px]" />
                                </FormItem>
                            )}
                        />
                        <Button
                            type="submit"
                            className="w-full h-8 text-[13px] font-medium rounded-[4px] mt-1"
                        >
                            {t("Login")}
                        </Button>
                    </form>
                </Form>

                {providers.length > 0 && (
                    <>
                        <div className="flex items-center gap-2 my-4">
                            <span className="flex-1 border-t border-border" />
                            <span className="text-[10px] uppercase tracking-widest text-muted-foreground/50">
                                or
                            </span>
                            <span className="flex-1 border-t border-border" />
                        </div>
                        <div className="flex flex-col gap-2">
                            {providers.map((p: string, i: number) => (
                                <Button
                                    key={i}
                                    variant="outline"
                                    className="w-full h-8 text-[13px] gap-2 rounded-[4px]"
                                    onClick={() => loginWith(p)}
                                >
                                    {p === "GitHub" && <GitHubIcon className="size-3.5" />}
                                    {p}
                                </Button>
                            ))}
                        </div>
                    </>
                )}
            </div>

            <p className="text-center text-[10px] text-muted-foreground/35 mt-5">
                © 2019–{new Date().getFullYear()} {t("nezha")}
            </p>
        </div>
    )
}

export default Login
