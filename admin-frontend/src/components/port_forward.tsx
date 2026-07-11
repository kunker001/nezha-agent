import { createPortForward, updatePortForward } from "@/api/port_forward"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { IconButton } from "@/components/xui/icon-button"
import { ModelPortForward } from "@/types"
import { zodResolver } from "@hookform/resolvers/zod"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { KeyedMutator } from "swr"
import { z } from "zod"
import { useServer } from "@/hooks/useServer"
import { useMemo } from "react"
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"

import { Checkbox } from "./ui/checkbox"
import { Label } from "./ui/label"

interface PortForwardCardProps {
    data?: ModelPortForward
    mutate: KeyedMutator<ModelPortForward[]>
}

const portForwardFormSchema = z.object({
    name: z.string().min(1),
    enabled: z.boolean(),
    server_id: z.coerce.number().int(),
    listen_port: z.coerce.number().int(),
    target_host: z.string().min(1),
})

type PortForwardFormInput = z.input<typeof portForwardFormSchema>
type PortForwardFormData = z.output<typeof portForwardFormSchema>

export const PortForwardCard: React.FC<PortForwardCardProps> = ({ data, mutate }) => {
    const { t } = useTranslation()
    const form = useForm<PortForwardFormInput, unknown, PortForwardFormData>({
        resolver: zodResolver(portForwardFormSchema),
        defaultValues: data
            ? {
                name: data.name ?? "",
                enabled: data.enabled ?? false,
                server_id: data.server_id ?? 0,
                listen_port: data.listen_port ?? 0,
                target_host: data.target_host ?? "",
            }
            : {
                name: "",
                enabled: false,
                server_id: 0,
                listen_port: 0,
                target_host: "",
            },
        resetOptions: {
            keepDefaultValues: false,
        },
    })

    const { servers, serverGroups } = useServer()

    const groupedServers = useMemo(() => {
        if (!servers) return []
        const result: { groupName: string; servers: { id: number; name: string }[] }[] = []
        const groupedIds = new Set<number>()

        if (serverGroups) {
            for (const sg of serverGroups) {
                const groupServers = servers.filter(s => (sg.servers || []).includes(s.id))
                if (groupServers.length > 0) {
                    result.push({
                        groupName: sg.group.name,
                        servers: groupServers,
                    })
                    for (const s of groupServers) {
                        groupedIds.add(s.id)
                    }
                }
            }
        }

        const ungrouped = servers.filter(s => !groupedIds.has(s.id))
        if (ungrouped.length > 0) {
            result.push({
                groupName: t("Results.Ungrouped") || "Ungrouped",
                servers: ungrouped,
            })
        }

        return result
    }, [servers, serverGroups, t])

    const [open, setOpen] = useState(false)

    const onSubmit = async (values: PortForwardFormData) => {
        try {
            if (data?.id) {
                await updatePortForward(data.id, values)
            } else {
                await createPortForward(values)
            }
        } catch (e: unknown) {
            console.error(e)
            toast(t("Error"), {
                description:
                    e instanceof Error && e.message ? e.message : t("Results.UnExpectedError"),
            })
            return
        }
        setOpen(false)
        await mutate()
        form.reset()
    }

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                {data ? <IconButton variant="outline" icon="edit" /> : <IconButton icon="plus" />}
            </DialogTrigger>
            <DialogContent className="sm:max-w-xl">
                <ScrollArea className="max-h-[calc(100dvh-5rem)] p-3">
                    <div className="items-center mx-1">
                        <DialogHeader>
                            <DialogTitle>{data ? t("EditPortForward") : t("CreatePortForward")}</DialogTitle>
                            <DialogDescription />
                        </DialogHeader>
                        <Form {...form}>
                            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-2 my-2">
                                <FormField
                                    control={form.control}
                                    name="name"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>{t("Name")}</FormLabel>
                                            <FormControl>
                                                <Input placeholder="My Port Forward Rule" {...field} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="server_id"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>{t("Server")}</FormLabel>
                                            <Select
                                                onValueChange={(val) => field.onChange(Number(val))}
                                                value={field.value ? String(field.value) : undefined}
                                            >
                                                <FormControl>
                                                    <SelectTrigger>
                                                        <SelectValue placeholder={t("Results.SelectServer") || "Select a server"} />
                                                    </SelectTrigger>
                                                </FormControl>
                                                <SelectContent>
                                                    {groupedServers.map((g) => (
                                                        <SelectGroup key={g.groupName}>
                                                            <SelectLabel>{g.groupName}</SelectLabel>
                                                            {g.servers.map((s) => (
                                                                <SelectItem key={s.id} value={String(s.id)}>
                                                                    [{s.id}] {s.name}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectGroup>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="listen_port"
                                    render={({ field }) => {
                                        const { value, ...fieldProps } = field
                                        return (
                                            <FormItem>
                                                <FormLabel>{t("ListenPort")}</FormLabel>
                                                <FormControl>
                                                    <Input
                                                        type="number"
                                                        placeholder="2222"
                                                        value={String(value ?? "")}
                                                        {...fieldProps}
                                                    />
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>
                                        )
                                    }}
                                />
                                <FormField
                                    control={form.control}
                                    name="target_host"
                                    render={({ field }) => (
                                        <FormItem>
                                            <FormLabel>{t("TargetService")}</FormLabel>
                                            <FormControl>
                                                <Input
                                                    placeholder="127.0.0.1:22 (with port)"
                                                    {...field}
                                                />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name="enabled"
                                    render={({ field }) => (
                                        <FormItem className="flex items-center space-x-2">
                                            <FormControl>
                                                <div className="flex items-center gap-2">
                                                    <Checkbox
                                                        checked={field.value === true}
                                                        onCheckedChange={field.onChange}
                                                    />
                                                    <Label className="text-sm">{t("Enable")}</Label>
                                                </div>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <DialogFooter className="justify-end">
                                    <DialogClose asChild>
                                        <Button type="button" className="my-2" variant="secondary">
                                            {t("Close")}
                                        </Button>
                                    </DialogClose>
                                    <Button type="submit" className="my-2">
                                        {t("Confirm")}
                                    </Button>
                                </DialogFooter>
                            </form>
                        </Form>
                    </div>
                </ScrollArea>
            </DialogContent>
        </Dialog>
    )
}
