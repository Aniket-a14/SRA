"use client";

import React, { useState } from "react";
import { useParams } from "next/navigation";
import { AlertTriangle, Copy, Trash2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgRole } from "@/types/organization";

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

    const emailRequired = inviteRole !== "MEMBER";

    const handleInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization) return;
        const trimmedEmail = inviteEmail.trim().toLowerCase();
        if (inviteRole !== "MEMBER" && !trimmedEmail) {
            toast.error(`An email address is required to invite a ${inviteRole}.`);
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

    const members = organization?.members || [];
    const invites = organization?.invites || [];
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
            title="Members & Governance Roles"
            subtitle="Manage enterprise roles: OWNER, ADMIN, STANDARDS_ARCHITECT, APPROVER, MEMBER, and AUDITOR."
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading organization roster...</div>
            ) : (
                <div className="space-y-6">
                    {organization.capabilities?.canManageMembers && (
                        <div className="org-card p-4 space-y-3">
                            <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                <UserPlus className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                                Issue Organization Invitation
                            </h2>
                            <form onSubmit={handleInvite} className="space-y-2">
                                <div className="flex flex-wrap gap-2">
                                    <input
                                        type="email"
                                        aria-label="Invitee email"
                                        required={emailRequired}
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                        placeholder={
                                            emailRequired
                                                ? `Invitee email (required for ${inviteRole})`
                                                : "Restrict to email (optional for MEMBER)"
                                        }
                                        className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded border border-[var(--org-border)]"
                                    />
                                    <select
                                        aria-label="Invite role"
                                        value={inviteRole}
                                        onChange={(e) => setInviteRole(e.target.value as OrgRole)}
                                        className="px-3 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                    >
                                        {ASSIGNABLE_ROLES.filter((r) => r !== "ADMIN" || organization.capabilities?.canManageAdmins).map((role) => (
                                            <option key={role} value={role}>{role}</option>
                                        ))}
                                    </select>
                                    <button
                                        type="submit"
                                        disabled={busy || (emailRequired && !inviteEmail.trim())}
                                        className="px-4 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                                    >
                                        Generate Invite Link
                                    </button>
                                </div>
                                <p className="text-[11px] text-[var(--org-ink-muted)]">
                                    {emailRequired
                                        ? `Email is required to invite ${inviteRole}. Open invite links are only permitted for MEMBER.`
                                        : "Optional for MEMBER: leave blank to generate an open invite link, or enter an email to lock the invite."}
                                </p>
                            </form>

                            {lastInviteUrl && (
                                <div className="flex items-center justify-between gap-2 p-2.5 rounded bg-[var(--org-accent-soft)] border border-blue-200 text-xs">
                                    <code className="truncate font-mono text-[11px]">{lastInviteUrl}</code>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            navigator.clipboard?.writeText(lastInviteUrl);
                                            toast.success("Copied invite link");
                                        }}
                                        className="px-2 py-1 rounded bg-white border border-[var(--org-border)] text-[11px] inline-flex items-center gap-1 shrink-0"
                                    >
                                        <Copy className="w-3 h-3" /> Copy
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    <div className="org-card overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)] flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-[var(--org-ink-muted)]" />
                            <h2 className="text-xs font-semibold uppercase tracking-wide">Active Roster ({members.length})</h2>
                        </div>
                        <div className="divide-y divide-[var(--org-border)]">
                            {members.map((m) => {
                                const isOwner = m.userId === organization.ownerId || m.role === "OWNER";
                                const canEdit =
                                    organization.capabilities?.canManageMembers &&
                                    !isOwner &&
                                    (m.role !== "ADMIN" || organization.capabilities?.canManageAdmins);
                                return (
                                    <div key={m.id} className="px-4 py-3 flex items-center justify-between gap-3">
                                        <div className="min-w-0">
                                            <div className="text-xs font-semibold truncate">
                                                {m.user?.name || m.user?.email}
                                                {m.userId === user?.id && <span className="ml-2 org-badge text-[10px]">You</span>}
                                            </div>
                                            <div className="text-[11px] font-mono text-[var(--org-ink-muted)]">{m.user?.email}</div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            {canEdit ? (
                                                <select
                                                    aria-label={`Role for ${m.user?.email}`}
                                                    value={m.role}
                                                    disabled={busy}
                                                    onChange={(e) => handleRoleChange(m.userId, e.target.value as OrgRole)}
                                                    className="px-2 py-1 text-xs font-mono rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                                >
                                                    {ASSIGNABLE_ROLES.filter((r) => r !== "ADMIN" || organization.capabilities?.canManageAdmins).map((r) => (
                                                        <option key={r} value={r}>{r}</option>
                                                    ))}
                                                </select>
                                            ) : (
                                                <span className="org-badge text-[10px]">{m.role}</span>
                                            )}

                                            {canEdit && (
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={() => handleRemoveMember(m.userId)}
                                                    className="p-1.5 rounded border border-[var(--org-border)] text-[var(--org-ink-muted)] hover:text-[var(--org-danger)] hover:border-[var(--org-danger)]"
                                                    title="Remove member"
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {invites.length > 0 && (
                        <div className="org-card overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)]">
                                <h2 className="text-xs font-semibold uppercase tracking-wide">Pending Invitations ({invites.length})</h2>
                            </div>
                            <div className="divide-y divide-[var(--org-border)]">
                                {invites.map((inv) => (
                                    <div key={inv.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                                        <div>
                                            <span className="font-mono font-medium">{inv.email || "Open Invite Token"}</span>
                                            <span className="mx-2 org-badge text-[10px]">{inv.role}</span>
                                            <span className="text-[11px] text-[var(--org-ink-muted)]">
                                                Expires {new Date(inv.expiresAt).toLocaleDateString()}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => handleRevokeInvite(inv.id)}
                                            className="text-xs text-[var(--org-danger)] hover:underline"
                                        >
                                            Revoke
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {isCurrentOwner && (
                        <div className="org-card p-4 space-y-3 border-amber-300/70">
                            <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5 text-amber-800">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Transfer Organization Ownership
                            </h2>
                            <p className="text-xs text-[var(--org-ink-muted)]">
                                Transfer ownership of {organization.name} to another active member. You will be demoted to ADMIN and any pending ADMIN invites you issued will be revoked.
                            </p>
                            {transferCandidates.length === 0 ? (
                                <p className="text-xs text-[var(--org-ink-muted)]">
                                    Add at least one other member to transfer organization ownership.
                                </p>
                            ) : (
                                <div className="space-y-3">
                                    <div className="flex flex-wrap gap-2">
                                        <select
                                            aria-label="New organization owner"
                                            value={transferTargetUserId}
                                            disabled={busy}
                                            onChange={(e) => {
                                                setTransferTargetUserId(e.target.value);
                                                setConfirmingTransfer(false);
                                            }}
                                            className="flex-1 min-w-[220px] px-3 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                        >
                                            <option value="">Select a member to become OWNER...</option>
                                            {transferCandidates.map((m) => (
                                                <option key={m.userId} value={m.userId}>
                                                    {m.user?.name ? `${m.user.name} (${m.user.email})` : m.user?.email} — {m.role}
                                                </option>
                                            ))}
                                        </select>
                                        <button
                                            type="button"
                                            disabled={busy || !transferTargetUserId}
                                            onClick={() => setConfirmingTransfer(true)}
                                            className="px-4 py-1.5 rounded text-xs font-semibold bg-amber-700 text-white disabled:opacity-50"
                                        >
                                            Transfer Ownership
                                        </button>
                                    </div>

                                    {confirmingTransfer && selectedTransferMember && (
                                        <div className="p-3 rounded border border-amber-300 bg-amber-50/70 space-y-2 text-xs">
                                            <p className="font-medium text-amber-900">
                                                Confirm ownership transfer of &ldquo;{organization.name}&rdquo; to{" "}
                                                <span className="font-mono">
                                                    {selectedTransferMember.user?.name || selectedTransferMember.user?.email}
                                                </span>
                                                ? You will become an ADMIN and lose owner-only privileges.
                                            </p>
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={handleTransferOwnership}
                                                    className="px-3 py-1.5 rounded text-xs font-semibold bg-red-700 text-white disabled:opacity-50"
                                                >
                                                    Confirm Transfer
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={() => setConfirmingTransfer(false)}
                                                    className="px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)] bg-[var(--org-surface)]"
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </OrgPortalShell>
    );
}
