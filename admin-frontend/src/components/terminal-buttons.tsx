import { Bot, Terminal as TerminalIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "./ui/button"
import { IconButton } from "./xui/icon-button"

export const TerminalButton = ({ id, menuItem = false }: { id: number; menuItem?: boolean }) => {
    const { t } = useTranslation()
    const handleOpenNewTab = () => window.open(`/dashboard/terminal/${id}`, "_blank")

    if (menuItem) {
        return (
            <button
                type="button"
                onClick={handleOpenNewTab}
                className="flex w-full items-center px-2 py-2 text-sm hover:bg-accent hover:text-accent-foreground"
            >
                <TerminalIcon className="mr-2 h-4 w-4" />
                <span>{t("Terminal")}</span>
            </button>
        )
    }

    return <IconButton variant="outline" icon="terminal" onClick={handleOpenNewTab} />
}

export const AIOpsTerminalButton = ({
    id,
    menuItem = false,
}: {
    id: number
    menuItem?: boolean
}) => {
    const { t } = useTranslation()
    const handleOpenNewTab = () =>
        window.open(`/dashboard/terminal/ai?server_id=${id}`, "_blank")

    if (menuItem) {
        return (
            <button
                type="button"
                onClick={handleOpenNewTab}
                className="flex w-full items-center px-2 py-2 text-sm hover:bg-accent hover:text-accent-foreground"
            >
                <Bot className="mr-2 h-4 w-4" />
                <span>{t("AIOps")}</span>
            </button>
        )
    }

    return (
        <Button variant="outline" size="icon" onClick={handleOpenNewTab}>
            <Bot className="h-4 w-4" />
        </Button>
    )
}
