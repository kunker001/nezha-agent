import {
    approveRejectedAgentDevice,
    denyRejectedAgentDevice,
    listApprovalUsers,
    listRejectedAgentDevices,
} from "@/api/rejected-agent-devices"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Check, X } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import useSWR from "swr"

export default function RejectedAgentDevicesPage() {
    const { t } = useTranslation()
    const { data, error, mutate } = useSWR("/api/v1/rejected-agent-devices", listRejectedAgentDevices)
    const { data: users } = useSWR("/api/v1/user", listApprovalUsers)
    const [selectedUsers, setSelectedUsers] = useState<Record<number, number>>({})
    const [pending, setPending] = useState<number | null>(null)

    useEffect(() => {
        if (error) toast.error(t("Error"), { description: error.message })
    }, [error, t])

    const decide = async (id: number, approve: boolean) => {
        setPending(id)
        try {
            if (approve) await approveRejectedAgentDevice(id, selectedUsers[id] || 0)
            else await denyRejectedAgentDevice(id)
            await mutate()
            toast.success(t("Success"))
        } catch (e) {
            toast.error(t("Error"), { description: e instanceof Error ? e.message : String(e) })
        } finally {
            setPending(null)
        }
    }

    return (
        <div className="w-full space-y-4">
            <div>
                <h1 className="text-lg font-semibold">{t("RejectedAgentDevices")}</h1>
                <p className="text-sm text-muted-foreground">{t("RejectedAgentDevicesDescription")}</p>
            </div>
            <Table>
                <TableHeader><TableRow>
                    <TableHead>{t("ClientUUID")}</TableHead>
                    <TableHead>{t("AgentKey")}</TableHead>
                    <TableHead>{t("LastIP")}</TableHead>
                    <TableHead>{t("Attempts")}</TableHead>
                    <TableHead>{t("Actions")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                    {!data?.length ? <TableRow><TableCell colSpan={5} className="h-24 text-center">{t("NoResults")}</TableCell></TableRow> : data.map((device) => (
                        <TableRow key={device.id}>
                            <TableCell className="font-mono text-xs">{device.client_uuid}</TableCell>
                            <TableCell className="font-mono">{device.secret_hint}</TableCell>
                            <TableCell>{device.last_ip || "-"}</TableCell>
                            <TableCell>{device.attempts}</TableCell>
                            <TableCell>
                                <div className="flex items-center gap-2">
                                    <select
                                        className="h-8 rounded-md border bg-background px-2 text-sm"
                                        value={selectedUsers[device.id] || 0}
                                        onChange={(e) => setSelectedUsers((current) => ({ ...current, [device.id]: Number(e.target.value) }))}
                                    >
                                        <option value={0}>{t("GlobalAgent")}</option>
                                        {users?.map((user) => <option key={user.id} value={user.id}>{user.username}</option>)}
                                    </select>
                                    <Button size="sm" onClick={() => decide(device.id, true)} disabled={pending === device.id} title={t("Approve")}><Check />{t("Approve")}</Button>
                                    <Button size="sm" variant="outline" onClick={() => decide(device.id, false)} disabled={pending === device.id} title={t("Deny")}><X />{t("Deny")}</Button>
                                </div>
                            </TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </div>
    )
}
