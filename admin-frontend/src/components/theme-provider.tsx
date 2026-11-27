import { LinkProvider, type LinkComponentType } from "@astryxdesign/core/Link"
import { Theme as AstryxTheme } from "@astryxdesign/core/theme"
import { neutralTheme } from "@astryxdesign/theme-neutral/built"
import { createContext, useContext, useEffect, useState } from "react"
import { Link as RouterLink, type LinkProps as RouterLinkProps } from "react-router-dom"

export type Theme = "dark" | "light" | "system"

type ThemeProviderProps = {
    children: React.ReactNode
    defaultTheme?: Theme
    storageKey?: string
}

type ThemeProviderState = {
    theme: Theme
    setTheme: (theme: Theme) => void
}

const initialState: ThemeProviderState = {
    theme: "system",
    setTheme: () => null,
}

const ThemeProviderContext = createContext<ThemeProviderState>(initialState)

type AstryxRouterLinkProps = Omit<RouterLinkProps, "to"> & {
    href?: string
    to?: RouterLinkProps["to"]
}

function AstryxRouterLink({ href, to, ...rest }: AstryxRouterLinkProps) {
    return <RouterLink to={to ?? href ?? "#"} {...rest} />
}

export function ThemeProvider({
    children,
    defaultTheme = "system",
    storageKey = "vite-ui-theme",
    ...props
}: ThemeProviderProps) {
    const [theme, setTheme] = useState<Theme>(
        () => (localStorage.getItem(storageKey) as Theme) || defaultTheme,
    )

    useEffect(() => {
        const root = window.document.documentElement

        root.classList.remove("light", "dark")

        if (theme === "system") {
            const systemTheme = window.matchMedia("(prefers-color-scheme: dark)").matches
                ? "dark"
                : "light"

            root.classList.add(systemTheme)
            return
        }

        root.classList.add(theme)
    }, [theme])

    const value = {
        theme,
        setTheme: (nextTheme: Theme) => {
            localStorage.setItem(storageKey, nextTheme)
            setTheme(nextTheme)
        },
    }

    return (
        <ThemeProviderContext.Provider {...props} value={value}>
            <AstryxTheme theme={neutralTheme} mode={theme}>
                <LinkProvider component={AstryxRouterLink as unknown as LinkComponentType}>
                    {children}
                </LinkProvider>
            </AstryxTheme>
        </ThemeProviderContext.Provider>
    )
}

export const useTheme = () => {
    const context = useContext(ThemeProviderContext)

    if (context === undefined) throw new Error("useTheme must be used within a ThemeProvider")

    return context
}
