import { Theme, useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Moon, Sun } from "lucide-react"
import { useTranslation } from "react-i18next"

export function ModeToggle() {
    const { t } = useTranslation()
    const { setTheme } = useTheme()

    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-7 w-7 focus-visible:ring-0" size="icon">
                    <Sun className="h-3.5 w-3.5 rotate-0 scale-100 transition-transform dark:-rotate-90 dark:scale-0" />
                    <Moon className="absolute h-3.5 w-3.5 rotate-90 scale-0 transition-transform dark:rotate-0 dark:scale-100" />
                    <span className="sr-only">Toggle theme</span>
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="text-[13px]">
                <DropdownMenuItem className="h-8 cursor-pointer" onClick={() => setTheme("light" as Theme)}>
                    {t("theme.light")}
                </DropdownMenuItem>
                <DropdownMenuItem className="h-8 cursor-pointer" onClick={() => setTheme("dark" as Theme)}>
                    {t("theme.dark")}
                </DropdownMenuItem>
                <DropdownMenuItem className="h-8 cursor-pointer" onClick={() => setTheme("system" as Theme)}>
                    {t("theme.system")}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
