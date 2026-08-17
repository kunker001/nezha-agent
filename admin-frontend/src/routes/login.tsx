import { Oauth2RequestType, getOauth2RedirectURL } from "@/api/oauth2"
import { Button } from "@/components/ui/button"
import {
    Card,
    CardContent,
    CardDescription,
    CardFooter,
    CardHeader,
    CardTitle,
} from "@/components/ui/card"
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
        <div className="flex w-full max-w-sm flex-col gap-6">
            <div className="flex flex-col items-center gap-2 text-center">
                <img className="h-8 w-8" src="/dashboard/logo.svg" alt="logo" />
                <h1 className="text-xl font-semibold tracking-tight">{siteName}</h1>
                <p className="text-sm text-muted-foreground">Sign in to your account</p>
            </div>

            <Card>
                <CardHeader className="space-y-1">
                    <CardTitle className="text-base">{t("Login")}</CardTitle>
                    <CardDescription>Enter your credentials to continue</CardDescription>
                </CardHeader>
                <CardContent>
                    <Form {...form}>
                        <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
                            <FormField
                                control={form.control}
                                name="username"
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>{t("Username")}</FormLabel>
                                        <FormControl>
                                            <Input
                                                placeholder="admin"
                                                autoComplete="username"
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
                                    <FormItem>
                                        <FormLabel>{t("Password")}</FormLabel>
                                        <FormControl>
                                            <Input
                                                type="password"
                                                placeholder="••••••••"
                                                autoComplete="current-password"
                                                {...field}
                                            />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <Button type="submit" className="w-full">
                                {t("Login")}
                            </Button>
                        </form>
                    </Form>

                    {providers.length > 0 && (
                        <div className="mt-6 grid gap-4">
                            <div className="relative">
                                <div className="absolute inset-0 flex items-center">
                                    <Separator />
                                </div>
                                <div className="relative flex justify-center text-xs uppercase">
                                    <span className="bg-card px-2 text-muted-foreground">
                                        Or continue with
                                    </span>
                                </div>
                            </div>
                            <div className="grid gap-2">
                                {providers.map((p: string, i: number) => (
                                    <Button
                                        key={i}
                                        variant="outline"
                                        className="w-full"
                                        type="button"
                                        onClick={() => loginWith(p)}
                                    >
                                        {p === "GitHub" && <GitHubIcon className="size-4" />}
                                        {p}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    )}
                </CardContent>
                <CardFooter className="justify-center">
                    <p className="text-xs text-muted-foreground">
                        © 2019–{new Date().getFullYear()} {t("nezha")}
                    </p>
                </CardFooter>
            </Card>
        </div>
    )
}

export default Login
