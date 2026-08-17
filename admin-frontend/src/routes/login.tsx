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

    useEffect(() => {
        const oauth2 = new URLSearchParams(window.location.search).get("oauth2")
        if (oauth2) {
            loginOauth2()
        }
    }, [loginOauth2])

    const form = useForm<z.infer<typeof formSchema>>({
        resolver: zodResolver(formSchema),
        defaultValues: {
            username: "",
            password: "",
        },
    })

    function onSubmit(values: z.infer<typeof formSchema>) {
        login(values.username, values.password)
    }

    async function loginWith(provider: string) {
        try {
            const redirectUrl = await getOauth2RedirectURL(provider, Oauth2RequestType.LOGIN)
            window.location.assign(redirectUrl.redirect!)
        } catch (error: any) {
            toast.error(error.message)
        }
    }

    const { t } = useTranslation()
    const siteName = settingData?.config?.site_name || t("nezha")
    const hasOauth = settingData?.config?.oauth2_providers && settingData.config.oauth2_providers.length > 0

    return (
        <div className="w-full max-w-sm mx-4">
            {/* Brand mark */}
            <div className="flex flex-col items-center mb-8 gap-3">
                <img
                    className="h-8 w-8 opacity-90"
                    src="/dashboard/logo.svg"
                    alt="logo"
                />
                <div className="text-center">
                    <h1 className="text-lg font-semibold text-foreground tracking-tight">
                        {siteName}
                    </h1>
                    <p className="text-xs text-muted-foreground mt-0.5">
                        {t("Login")}
                    </p>
                </div>
            </div>

            {/* Card */}
            <div className="bg-card border border-border rounded-lg p-6 shadow-sm">
                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                        <FormField
                            control={form.control}
                            name="username"
                            render={({ field }) => (
                                <FormItem className="space-y-1.5">
                                    <FormLabel className="text-xs font-medium text-muted-foreground">
                                        {t("Username")}
                                    </FormLabel>
                                    <FormControl>
                                        <Input
                                            placeholder="admin"
                                            autoComplete="username"
                                            className="h-9 text-sm"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage className="text-xs" />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="password"
                            render={({ field }) => (
                                <FormItem className="space-y-1.5">
                                    <FormLabel className="text-xs font-medium text-muted-foreground">
                                        {t("Password")}
                                    </FormLabel>
                                    <FormControl>
                                        <Input
                                            type="password"
                                            placeholder="••••••••"
                                            autoComplete="current-password"
                                            className="h-9 text-sm"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage className="text-xs" />
                                </FormItem>
                            )}
                        />
                        <Button
                            type="submit"
                            className="w-full h-9 text-sm font-medium mt-1"
                        >
                            {t("Login")}
                        </Button>
                    </form>
                </Form>

                {hasOauth && (
                    <>
                        <div className="relative my-4">
                            <div className="absolute inset-0 flex items-center">
                                <span className="w-full border-t border-border" />
                            </div>
                            <div className="relative flex justify-center">
                                <span className="bg-card px-2 text-[10px] uppercase tracking-widest text-muted-foreground">
                                    or
                                </span>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2">
                            {settingData!.config!.oauth2_providers!.map((p: string, idx: number) => (
                                <Button
                                    key={idx}
                                    variant="outline"
                                    className="w-full h-9 text-sm gap-2"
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

            <p className="text-center text-[10px] text-muted-foreground/50 mt-6">
                © 2019-{new Date().getFullYear()} {t("nezha")}
            </p>
        </div>
    )
}

export default Login
