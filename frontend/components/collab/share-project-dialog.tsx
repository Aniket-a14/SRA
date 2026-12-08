"use client";

import { roleLabel } from "@/lib/utils";
import React, { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Check, Link2, Trash2, UserPlus, Loader2 } from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    createProjectInvite,
    fetchProjectMembers,
    removeProjectMember,
    revokeProjectInvite,
    updateProjectMemberRole,
} from "@/lib/projects-api";
import type { ProjectMembersResponse } from "@/types/project";

type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

interface ShareProjectDialogProps {
    projectId: string | null | undefined;
    projectName?: string;
    token: string;
    authFetch: AuthFetch;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export function ShareProjectDialog({
    projectId,
    projectName = "Project",
    token,
    authFetch,
    open,
    onOpenChange,
}: ShareProjectDialogProps) {
    const [loading, setLoading] = useState(false);
    const [data, setData] = useState<ProjectMembersResponse | null>(null);
    const [inviteRole, setInviteRole] = useState<"EDITOR" | "VIEWER">("EDITOR");
    const [inviteEmail, setInviteEmail] = useState("");
    const [creating, setCreating] = useState(false);
    const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const loadMembers = useCallback(async () => {
        if (!projectId || !token) return;
        setLoading(true);
        try {
            const result = await fetchProjectMembers(token, projectId, authFetch);
            setData(result);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to load collaborators");
        } finally {
            setLoading(false);
        }
    }, [projectId, token, authFetch]);

    useEffect(() => {
        if (open && projectId && token) {
            Promise.resolve().then(() => {
                setLastInviteUrl(null);
                setCopied(false);
                void loadMembers();
            });
        }
    }, [open, projectId, token, loadMembers]);

    const handleCreateInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!projectId) return;
        setCreating(true);
        try {
            const payload: { role: "EDITOR" | "VIEWER"; email?: string } = { role: inviteRole };
            if (inviteEmail.trim()) payload.email = inviteEmail.trim();
            const res = await createProjectInvite(token, projectId, payload, authFetch);
            setLastInviteUrl(res.inviteUrl);
            setInviteEmail("");
            await navigator.clipboard?.writeText(res.inviteUrl).catch(() => {});
            setCopied(true);
            toast.success("Invite link created and copied");
            await loadMembers();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create invite");
        } finally {
            setCreating(false);
        }
    };

    const handleRoleChange = async (memberId: string, role: "EDITOR" | "VIEWER") => {
        if (!projectId) return;
        try {
            await updateProjectMemberRole(token, projectId, memberId, role, authFetch);
            toast.success("Updated member role");
            await loadMembers();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to update role");
        }
    };

    const handleRemoveMember = async (memberId: string) => {
        if (!projectId) return;
        try {
            await removeProjectMember(token, projectId, memberId, authFetch);
            toast.success("Member removed");
            await loadMembers();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to remove member");
        }
    };

    const handleRevokeInvite = async (inviteId: string) => {
        if (!projectId) return;
        try {
            await revokeProjectInvite(token, projectId, inviteId, authFetch);
            toast.success("Invite revoked");
            await loadMembers();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to revoke invite");
        }
    };

    const isOwner = data?.myRole === "OWNER";

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Share &ldquo;{projectName}&rdquo;</DialogTitle>
                    <DialogDescription>
                        Invite teammates to view or co-edit analyses in this project in real time.
                    </DialogDescription>
                </DialogHeader>

                {loading && !data ? (
                    <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading members…
                    </div>
                ) : (
                    <div className="space-y-5">
                        {isOwner && (
                            <form onSubmit={handleCreateInvite} className="space-y-3 rounded-lg border border-border p-3 bg-muted/20">
                                <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                                    <UserPlus className="h-3.5 w-3.5" /> Create invite link
                                </div>
                                <div className="flex flex-col sm:flex-row gap-2">
                                    <Input
                                        type="email"
                                        placeholder="Optional: restrict to email…"
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                        className="flex-1 h-9 text-sm"
                                    />
                                    <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as "EDITOR" | "VIEWER")}>
                                        <SelectTrigger className="w-full sm:w-28 h-9 text-xs">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="EDITOR">Editor</SelectItem>
                                            <SelectItem value="VIEWER">Viewer</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <Button type="submit" size="sm" className="h-9" disabled={creating}>
                                        {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Create"}
                                    </Button>
                                </div>

                                {lastInviteUrl && (
                                    <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs">
                                        <Link2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                        <span className="truncate font-mono flex-1">{lastInviteUrl}</span>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 px-2"
                                            onClick={() => {
                                                void navigator.clipboard?.writeText(lastInviteUrl);
                                                setCopied(true);
                                            }}
                                        >
                                            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                                        </Button>
                                    </div>
                                )}
                            </form>
                        )}

                        <div className="space-y-2">
                            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">People with access</p>
                            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                {data?.owner && (
                                    <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2 text-sm">
                                        <div className="min-w-0">
                                            <p className="font-medium truncate">{data.owner.name || data.owner.email || "Owner"}</p>
                                            {data.owner.email && (
                                                <p className="text-xs text-muted-foreground truncate">{data.owner.email}</p>
                                            )}
                                        </div>
                                        <Badge variant="outline">Owner</Badge>
                                    </div>
                                )}

                                {data?.members.map((m) => (
                                    <div key={m.id} className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-3 py-2 text-sm">
                                        <div className="min-w-0">
                                            <p className="font-medium truncate">{m.user.name || m.user.email || "Member"}</p>
                                            {m.user.email && (
                                                <p className="text-xs text-muted-foreground truncate">{m.user.email}</p>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            {isOwner ? (
                                                <>
                                                    <Select
                                                        value={m.role}
                                                        onValueChange={(v) => void handleRoleChange(m.id, v as "EDITOR" | "VIEWER")}
                                                    >
                                                        <SelectTrigger className="w-24 h-8 text-xs">
                                                            <SelectValue />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            <SelectItem value="EDITOR">Editor</SelectItem>
                                                            <SelectItem value="VIEWER">Viewer</SelectItem>
                                                        </SelectContent>
                                                    </Select>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-8 w-8 text-destructive hover:bg-destructive/10"
                                                        onClick={() => void handleRemoveMember(m.id)}
                                                        aria-label={`Remove ${m.user.name || m.user.email}`}
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </Button>
                                                </>
                                            ) : (
                                                <Badge variant="secondary">{roleLabel(m.role)}</Badge>
                                            )}
                                        </div>
                                    </div>
                                ))}

                                {(!data?.members || data.members.length === 0) && (
                                    <p className="text-xs text-muted-foreground italic py-1">No collaborators added yet.</p>
                                )}
                            </div>
                        </div>

                        {isOwner && data?.pendingInvites && data.pendingInvites.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Pending invites</p>
                                <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                                    {data.pendingInvites.map((inv) => (
                                        <div key={inv.id} className="flex items-center justify-between rounded-md border border-dashed border-border px-3 py-1.5 text-xs">
                                            <div className="min-w-0">
                                                <span className="font-medium">{inv.email || "Anyone with link"}</span>
                                                <span className="ml-2 text-muted-foreground">({roleLabel(inv.role)})</span>
                                            </div>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-7 text-xs text-destructive hover:bg-destructive/10"
                                                onClick={() => void handleRevokeInvite(inv.id)}
                                            >
                                                Revoke
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
