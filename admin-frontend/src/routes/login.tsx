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
import { Separator } from "@/components/ui/separator"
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

    return (
        <div className="w-full max-w-[400px] mx-4 animate-in fade-in zoom-in-95 duration-300">
            <div className="bg-card/75 dark:bg-card/45 backdrop-blur-xl border border-border/80 shadow-2xl rounded-2xl p-8 flex flex-col space-y-6 relative overflow-hidden">
                {/* Decorative gradients */}
                <div className="absolute -top-10 -right-10 w-32 h-32 bg-primary/10 rounded-full blur-2xl pointer-events-none" />
                <div className="absolute -bottom-10 -left-10 w-32 h-32 bg-blue-500/10 rounded-full blur-2xl pointer-events-none" />

                {/* Logo & Brand */}
                <div className="flex flex-col items-center text-center space-y-2 pb-2">
                    <div className="h-12 w-12 bg-secondary rounded-2xl flex items-center justify-center shadow-inner border border-border/50 hover:scale-105 transition-transform duration-300">
                        <img className="h-8 w-8" src="/dashboard/logo.svg" alt="logo" />
                    </div>
                    <h1 className="text-xl font-bold text-foreground tracking-tight">
                        {settingData?.config?.site_name || t("nezha")}
                    </h1>
                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
                        {t("Login") || "Login"}
                    </p>
                </div>

                <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                        <FormField
                            control={form.control}
                            name="username"
                            render={({ field }) => (
                                <FormItem className="space-y-1.5">
                                    <FormLabel className="text-xs font-semibold text-muted-foreground/90 uppercase tracking-wider">{t("Username")}</FormLabel>
                                    <FormControl>
                                        <Input 
                                            placeholder="admin" 
                                            autoComplete="username" 
                                            className="h-10 bg-muted/20 border-border/80 focus-visible:ring-primary focus-visible:bg-background transition-all"
                                            {...field} 
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <FormField
                            control={form.control}
                            name="password"
                            render={({ field }) => (
                                <FormItem className="space-y-1.5">
                                    <FormLabel className="text-xs font-semibold text-muted-foreground/90 uppercase tracking-wider">{t("Password")}</FormLabel>
                                    <FormControl>
                                        <Input
                                            type="password"
                                            placeholder="••••••••"
                                            autoComplete="current-password"
                                            className="h-10 bg-muted/20 border-border/80 focus-visible:ring-primary focus-visible:bg-background transition-all"
                                            {...field}
                                        />
                                    </FormControl>
                                    <FormMessage />
                                </FormItem>
                            )}
                        />
                        <Button
                            type="submit"
                            className="w-full h-10 mt-2 rounded-lg font-semibold bg-gradient-to-r from-primary to-blue-600 hover:from-primary/95 hover:to-blue-600/95 text-primary-foreground shadow-md hover:shadow-lg hover:scale-[1.01] active:scale-[0.99] transition-all duration-200"
                        >
                            {t("Login")}
                        </Button>
                    </form>

                    {settingData?.config?.oauth2_providers &&
                        settingData?.config?.oauth2_providers.length > 0 && (
                        <div className="flex items-center my-4 w-full">
                            <Separator className="flex-1" />
                            <span className="px-3 text-[10px] uppercase tracking-widest text-muted-foreground font-bold">
                                Or Continue With
                            </span>
                            <Separator className="flex-1" />
                        </div>
                    )}
                </Form>

                {settingData?.config?.oauth2_providers &&
                    settingData?.config?.oauth2_providers.length > 0 && (
                    <div className="grid grid-cols-1 gap-2.5">
                        {settingData.config.oauth2_providers.map((p: string, idx: number) => (
                            <Button
                                key={idx}
                                variant="outline"
                                className="w-full h-10 font-semibold border-border/80 hover:bg-secondary/40 hover:text-primary transition-all rounded-lg"
                                onClick={() => loginWith(p)}
                            >
                                {p === "GitHub" && <GitHubIcon className="size-4 mr-2" />}
                                {p}
                            </Button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    )
}

export default Login
