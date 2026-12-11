"use client";

import { roleLabel } from "@/lib/utils";
import { countOrgHeadcount, ORG_VIEWER_CAP } from "@/lib/org-seats";
import React, { useState } from "react";
import { useParams } from "next/navigation";
import { Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { initials, Loading, NativeSelect, Notice, Section, StatusBadge } from "@/components/org/ui";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgRole } from "@/types/organization";
import { ORG_INCLUDED_PEOPLE } from "@/lib/org-billing";

const ASSIGNABLE_ROLES: OrgRole[] = [
    "MEMBER",
    "APPROVER",
    "STANDARDS_ARCHITECT",
    "AUDITOR",
    "ADMIN",
];

export default function OrgMembersPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const { user } = useAuth();
    const authFetch = useAuthFetch();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(slug);
    const [inviteEmail, setInviteEmail] = useState("");
    const [inviteRole, setInviteRole] = useState<OrgRole>("MEMBER");
    const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
    const [transferTargetUserId, setTransferTargetUserId] = useState("");
    const [confirmingTransfer, setConfirmingTransfer] = useState(false);
    const [busy, setBusy] = useState(false);

    const members = organization?.members || [];
    const invites = organization?.invites || [];
    const domainLocked = Boolean(organization?.policies?.security?.restrictInvitesToDomain && organization?.domain);
    const seatLimit = organization?.billing?.seatLimit ?? ORG_INCLUDED_PEOPLE;
    // Read-only Auditors are free viewers: they never use one of the paid seats.
    const { people: usedSeats, viewers: usedViewers } = countOrgHeadcount(members, invites)
    const emailRequired = inviteRole !== "MEMBER" || domainLocked;

    const handleInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization) return;
        const trimmedEmail = inviteEmail.trim().toLowerCase();
        if (inviteRole !== "MEMBER" && !trimmedEmail) {
            toast.error(`An email address is required for the ${roleLabel(inviteRole)} role.`);
            return;
        }
        if (domainLocked && organization.domain && trimmedEmail.split("@")[1] !== organization.domain.toLowerCase()) {
            toast.error(`Invites are restricted to @${organization.domain} email addresses.`);
            return;
        }
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.invites(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    role: inviteRole,
                    ...(trimmedEmail ? { email: trimmedEmail } : {}),
                }),
            });
            const data = await readApiJson<{ inviteUrl: string }>(res);
            setLastInviteUrl(data.inviteUrl);
            setInviteEmail("");
            toast.success("Organization invite link created");
            await refresh();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create invite");
        } finally {
            setBusy(false);
        }
    };

    const handleTransferOwnership = async () => {
        if (!organization || !transferTargetUserId) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.transferOwnership(organization.id), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ userId: transferTargetUserId }),
            });
            await readApiJson(res);
            toast.success("Organization ownership transferred");
            setTransferTargetUserId("");
            setConfirmingTransfer(false);
            await refresh();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to transfer ownership");
        } finally {
            setBusy(false);
        }
    };

    const handleRoleChange = async (memberUserId: string, nextRole: OrgRole) => {
        if (!organization) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.member(organization.slug, memberUserId), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: nextRole }),
            });
            await readApiJson(res);
            toast.success("Member role updated");
            await refresh();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Role update failed");
        } finally {
            setBusy(false);
        }
    };

    const handleRemoveMember = async (memberUserId: string) => {
        if (!organization) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.member(organization.slug, memberUserId), { method: "DELETE" });
            await readApiJson(res);
            toast.success("Member removed");
            await refresh();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to remove member");
        } finally {
            setBusy(false);
        }
    };

    const handleRevokeInvite = async (inviteId: string) => {
        if (!organization) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.revokeInvite(organization.slug, inviteId), { method: "DELETE" });
            await readApiJson(res);
            toast.success("Invite revoked");
            await refresh();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to revoke invite");
        } finally {
            setBusy(false);
        }
    };

    const isCurrentOwner = Boolean(
        organization && (organization.myRole === "OWNER" || (user?.id && organization.ownerId === user.id))
    );
    const transferCandidates = members.filter(
        (m) => m.userId !== organization?.ownerId && m.role !== "OWNER"
    );
    const selectedTransferMember = transferCandidates.find((m) => m.userId === transferTargetUserId) || null;

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Members"
            subtitle={`Who belongs to the organization and what each role can do (${usedSeats} of ${seatLimit} seats used, plus ${usedViewers} of ${ORG_VIEWER_CAP} free viewers).`}
        >
            {loading || !organization ? (
                <Loading label="Loading organization roster" />
            ) : (
                <div className="space-y-8">
                    {domainLocked && (
                        <Notice>
                            Security policy active: invites are restricted to verified @{organization.domain} email addresses.
                        </Notice>
                    )}
                    {organization.capabilities?.canManageMembers && (
                        <Section label="Invite someone">
                            <form onSubmit={handleInvite} className="space-y-2">
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <Input
                                        type="email"
                                        aria-label="Invitee email"
                                        required={emailRequired}
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                        placeholder={
                                            emailRequired
                                                ? `Email (required for ${roleLabel(inviteRole)})`
                                                : "Email (optional for members)"
                                        }
                                        className="flex-1"
                                    />
                                    <NativeSelect
                                        aria-label="Invite role"
                                        value={inviteRole}
                                        onChange={(e) => setInviteRole(e.target.value as OrgRole)}
                                        className="sm:w-56"
                                    >
                                        {ASSIGNABLE_ROLES.filter((r) => r !== "ADMIN" || organization.capabilities?.canManageAdmins).map((role) => (
                                            <option key={role} value={role}>{roleLabel(role)}</option>
                                        ))}
                                    </NativeSelect>
                                    <Button type="submit" disabled={busy || (emailRequired && !inviteEmail.trim())}>
                                        Create invite link
                                    </Button>
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {emailRequired
                                        ? `Email is required for the ${roleLabel(inviteRole)} role. Only member invites can be an open link.`
                                        : "Optional for members: leave blank for a link anyone can use, or enter an email so only that person can."}
                                </p>
                            </form>

                            {lastInviteUrl && (
                                <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-2">
                                    <code className="truncate font-mono text-xs">{lastInviteUrl}</code>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => {
                                            navigator.clipboard?.writeText(lastInviteUrl);
                                            toast.success("Copied invite link");
                                        }}
                                    >
                                        <Copy className="h-3.5 w-3.5" /> Copy
                                    </Button>
                                </div>
                            )}
                        </Section>
                    )}

                    <Section label={`Members (${members.length})`} bodyClassName="">
                        <div className="divide-y divide-border">
                            {members.map((m) => {
                                const isOwner = m.userId === organization.ownerId || m.role === "OWNER";
                                const canEdit =
                                    organization.capabilities?.canManageMembers &&
                                    !isOwner &&
                                    (m.role !== "ADMIN" || organization.capabilities?.canManageAdmins);
                                return (
                                    <div key={m.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                                        <div className="flex min-w-0 items-center gap-3">
                                            <Avatar className="h-8 w-8">
                                                <AvatarFallback className="text-xs">
                                                    {initials(m.user?.name || m.user?.email)}
                                                </AvatarFallback>
                                            </Avatar>
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2 text-sm font-medium">
                                                    <span className="truncate">{m.user?.name || m.user?.email}</span>
                                                    {m.userId === user?.id && <StatusBadge>You</StatusBadge>}
                                                </div>
                                                <div className="truncate font-mono text-xs text-muted-foreground">{m.user?.email}</div>
                                            </div>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
                                            {canEdit ? (
                                                <NativeSelect
                                                    aria-label={`Role for ${m.user?.email}`}
                                                    value={m.role}
                                                    disabled={busy}
                                                    onChange={(e) => handleRoleChange(m.userId, e.target.value as OrgRole)}
                                                    className="w-52 text-xs"
                                                >
                                                    {ASSIGNABLE_ROLES.filter((r) => r !== "ADMIN" || organization.capabilities?.canManageAdmins).map((r) => (
                                                        <option key={r} value={r}>{roleLabel(r)}</option>
                                                    ))}
                                                </NativeSelect>
                                            ) : (
                                                <StatusBadge>{roleLabel(m.role)}</StatusBadge>
                                            )}

                                            {canEdit && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon"
                                                    disabled={busy}
                                                    onClick={() => handleRemoveMember(m.userId)}
                                                    className="text-muted-foreground hover:text-destructive"
                                                    title="Remove member"
                                                    aria-label={`Remove ${m.user?.email}`}
                                                >
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </Section>

                    {invites.length > 0 && (
                        <Section label={`Pending invitations (${invites.length})`} bodyClassName="">
                            <div className="divide-y divide-border">
                                {invites.map((inv) => (
                                    <div key={inv.id} className="flex items-center justify-between gap-3 px-5 py-3">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <span className="truncate font-mono text-xs">{inv.email || "Open invite link"}</span>
                                            <StatusBadge>{roleLabel(inv.role)}</StatusBadge>
                                            <span className="text-xs text-muted-foreground">
                                                Expires {new Date(inv.expiresAt).toLocaleDateString()}
                                            </span>
                                        </div>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            disabled={busy}
                                            onClick={() => handleRevokeInvite(inv.id)}
                                            className="text-destructive hover:text-destructive"
                                        >
                                            Revoke
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        </Section>
                    )}

                    {isCurrentOwner && (
                        <Section label="Transfer ownership">
                            <p className="mb-4 text-sm text-muted-foreground">
                                Transfer ownership of {organization.name} to another active member. You will become an admin, and any admin invites you sent that are still open will be cancelled.
                            </p>
                            {transferCandidates.length === 0 ? (
                                <p className="text-sm text-muted-foreground">
                                    Add at least one other member to transfer organization ownership.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    <div className="flex flex-col gap-2 sm:flex-row">
                                        <NativeSelect
                                            aria-label="New organization owner"
                                            value={transferTargetUserId}
                                            disabled={busy}
                                            onChange={(e) => {
                                                setTransferTargetUserId(e.target.value);
                                                setConfirmingTransfer(false);
                                            }}
                                            className="flex-1"
                                        >
                                            <option value="">Select the new owner...</option>
                                            {transferCandidates.map((m) => (
                                                <option key={m.userId} value={m.userId}>
                                                    {m.user?.name ? `${m.user.name} (${m.user.email})` : m.user?.email} ({roleLabel(m.role)})
                                                </option>
                                            ))}
                                        </NativeSelect>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            disabled={busy || !transferTargetUserId}
                                            onClick={() => setConfirmingTransfer(true)}
                                        >
                                            Transfer Ownership
                                        </Button>
                                    </div>

                                    {confirmingTransfer && selectedTransferMember && (
                                        <Notice tone="warning" className="space-y-3">
                                            <p>
                                                Confirm ownership transfer of &ldquo;{organization.name}&rdquo; to{" "}
                                                <span className="font-mono">
                                                    {selectedTransferMember.user?.name || selectedTransferMember.user?.email}
                                                </span>
                                                ? You will become an admin and lose owner-only powers.
                                            </p>
                                            <div className="flex items-center gap-2">
                                                <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={handleTransferOwnership}>
                                                    Confirm Transfer
                                                </Button>
                                                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirmingTransfer(false)}>
                                                    Cancel
                                                </Button>
                                            </div>
                                        </Notice>
                                    )}
                                </div>
                            )}
                        </Section>
                    )}
                </div>
            )}
        </OrgPortalShell>
    );
}
