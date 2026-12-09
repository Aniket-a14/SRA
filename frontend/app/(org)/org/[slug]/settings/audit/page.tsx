"use client";

import React, { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Download } from "lucide-react";
import { OrgSettingsShell } from "@/components/org/org-settings-shell";
import { describeAction, Loading, Notice, Section } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ORG_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import type { OrgAuditLogEntry } from "@/types/organization";

export default function OrgAuditSettingsPage() {
    const params = useParams<{ slug: string }>();
    const { organization, organizations, loading } = useOrganizationDetail(params?.slug);
    const { data: logsData, isLoading: logsLoading } = useOrgQuery<{ logs: OrgAuditLogEntry[] }>(
        organization?.slug && organization.capabilities?.canViewAuditLogs
            ? ORG_ENDPOINTS.auditLogs(organization.slug, "?limit=200")
            : null
    );
    const [search, setSearch] = useState("");
    const logs = useMemo(() => logsData?.logs || [], [logsData]);

    const filteredLogs = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return logs;
        return logs.filter(
            (l) =>
                describeAction(l.action).toLowerCase().includes(q)
                || (l.action || "").toLowerCase().includes(q)
                || (l.user?.email || "").toLowerCase().includes(q)
                || (l.user?.name || "").toLowerCase().includes(q)
                || (l.resource || "").toLowerCase().includes(q)
        );
    }, [logs, search]);

    const handleDownloadJson = () => {
        if (!organization) return;
        const blob = new Blob([JSON.stringify(filteredLogs, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${organization.slug}-audit-log.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    };

    return (
        <OrgSettingsShell
            organization={organization}
            organizations={organizations}
            title="Audit log"
            subtitle="Immutable trail of organization memberships, templates, keys, onboarding, and baseline approvals."
        >
            {loading || !organization ? (
                <Loading label="Loading audit trail" />
            ) : !organization.capabilities?.canViewAuditLogs ? (
                <Notice>Only organization owners, admins, and auditors can view the audit trail.</Notice>
            ) : (
                <Section
                    label={`Audit events (${filteredLogs.length})`}
                    action={
                        <div className="flex items-center gap-2">
                            <Input
                                aria-label="Filter audit logs"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                placeholder="Filter by action or email..."
                                className="h-8 w-56 text-xs"
                            />
                            <Button type="button" size="sm" variant="outline" onClick={handleDownloadJson} disabled={filteredLogs.length === 0}>
                                <Download className="h-3.5 w-3.5" /> Export JSON
                            </Button>
                        </div>
                    }
                    bodyClassName=""
                >
                    {logsLoading && logs.length === 0 ? (
                        <div className="p-6"><Loading label="Loading audit events" /></div>
                    ) : filteredLogs.length === 0 ? (
                        <p className="p-6 text-sm text-muted-foreground">No matching audit events found.</p>
                    ) : (
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead className="px-5">Time</TableHead>
                                    <TableHead>Action</TableHead>
                                    <TableHead>Actor</TableHead>
                                    <TableHead className="px-5">Item</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredLogs.map((log) => (
                                    <TableRow key={log.id}>
                                        <TableCell className="whitespace-nowrap px-5 text-xs text-muted-foreground">
                                            {new Date(log.createdAt).toLocaleString()}
                                        </TableCell>
                                        <TableCell className="text-xs" title={log.action}>{describeAction(log.action)}</TableCell>
                                        <TableCell className="text-xs">{log.user?.email || log.user?.name || "System"}</TableCell>
                                        <TableCell className="px-5 text-xs text-muted-foreground" title={log.resourceId || undefined}>
                                            {describeAction(log.resource)}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    )}
                </Section>
            )}
        </OrgSettingsShell>
    );
}
