"use client";

import { roleLabel } from "@/lib/utils"
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
    AlertTriangle,
    CheckCircle2,
    Loader2,
    Lock,
    MessageSquare,
    Pencil,
    Reply,
    RotateCcw,
    Send,
    Trash2,
} from "lucide-react";
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    type AnalysisComment,
    type AuthFetch,
    CollabApiError,
    type CommentStatus,
    createCollabComment,
    deleteCollabComment,
    fetchCollabComments,
    updateCollabComment,
} from "@/lib/collab/collab-api";
import type { ProjectRole } from "@/lib/contracts/collab";

export interface ReviewSectionOption {
    id: string;
    label: string;
}

export interface ReviewAnchorDraft {
    sectionId?: string;
    fieldPath?: string | null;
    anchorQuote?: string | null;
    anchorStartRel?: string | null;
    anchorEndRel?: string | null;
}

interface ReviewCommentsSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    analysisId: string;
    token: string;
    authFetch: AuthFetch;
    enabled?: boolean;
    currentUserId?: string | null;
    role: ProjectRole;
    canEdit: boolean;
    isFinalized: boolean;
    docEpoch: string | null;
    commentsVersion: number;
    sections: ReviewSectionOption[];
    activeSectionId?: string | null;
    pendingAnchor?: ReviewAnchorDraft | null;
    onClearPendingAnchor?: () => void;
    onOpenCountChange?: (count: number) => void;
}

type StatusFilter = "ALL" | CommentStatus;

const STATUS_BADGE_CLASS: Record<CommentStatus, string> = {
    OPEN: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    RESOLVED: "border-slate-500/30 bg-slate-500/10 text-muted-foreground",
    ORPHANED: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
};

function formatTimestamp(iso: string): string {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

export function ReviewCommentsSheet({
    open,
    onOpenChange,
    analysisId,
    token,
    authFetch,
    enabled = true,
    currentUserId = null,
    role,
    canEdit,
    isFinalized,
    docEpoch,
    commentsVersion,
    sections,
    activeSectionId = null,
    pendingAnchor = null,
    onClearPendingAnchor,
    onOpenCountChange,
}: ReviewCommentsSheetProps) {
    const [comments, setComments] = useState<AnalysisComment[]>([]);
    const [hasLoaded, setHasLoaded] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

    const defaultSectionId = useMemo(
        () => pendingAnchor?.sectionId || activeSectionId || sections[0]?.id || "general",
        [pendingAnchor?.sectionId, activeSectionId, sections],
    );

    const [sectionOverride, setSectionOverride] = useState<string | null>(null);
    const [anchorQuoteOverride, setAnchorQuoteOverride] = useState<string | null>(null);
    const [newBody, setNewBody] = useState<string>("");

    const selectedSectionId = sectionOverride ?? defaultSectionId;
    const anchorQuote = anchorQuoteOverride ?? (pendingAnchor?.anchorQuote || "");

    const [replyingToId, setReplyingToId] = useState<string | null>(null);
    const [replyBody, setReplyBody] = useState<string>("");
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingBody, setEditingBody] = useState<string>("");
    const [busyCommentId, setBusyCommentId] = useState<string | null>(null);

    const sectionLabelMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const s of sections) map.set(s.id, s.label);
        return map;
    }, [sections]);

    const loadComments = useCallback(async () => {
        if (!enabled || !analysisId || !token) return;
        try {
            const payload = await fetchCollabComments(analysisId, token, {}, authFetch);
            const list = Array.isArray(payload.comments) ? payload.comments : [];
            setComments(list);
            setHasLoaded(true);
            const openCount = list.filter((c) => c.status === "OPEN").length;
            onOpenCountChange?.(openCount);
        } catch (err) {
            setHasLoaded(true);
            if (open) {
                const msg = err instanceof CollabApiError ? err.message : "Failed to load review comments";
                toast.error(msg);
            }
        }
    }, [enabled, analysisId, token, authFetch, open, onOpenCountChange]);

    useEffect(() => {
        if (!enabled || !analysisId || !token) return;
        let active = true;
        fetchCollabComments(analysisId, token, {}, authFetch)
            .then((payload) => {
                if (!active) return;
                const list = Array.isArray(payload.comments) ? payload.comments : [];
                setComments(list);
                setHasLoaded(true);
                const openCount = list.filter((c) => c.status === "OPEN").length;
                onOpenCountChange?.(openCount);
            })
            .catch((err) => {
                if (!active) return;
                setHasLoaded(true);
                if (open) {
                    const msg = err instanceof CollabApiError ? err.message : "Failed to load review comments";
                    toast.error(msg);
                }
            });
        return () => {
            active = false;
        };
    }, [enabled, analysisId, token, authFetch, commentsVersion, open, onOpenCountChange]);

    const counts = useMemo(() => {
        let openCount = 0;
        let resolvedCount = 0;
        let orphanedCount = 0;
        for (const c of comments) {
            if (c.status === "OPEN") openCount += 1;
            else if (c.status === "RESOLVED") resolvedCount += 1;
            else if (c.status === "ORPHANED") orphanedCount += 1;
        }
        return {
            ALL: comments.length,
            OPEN: openCount,
            RESOLVED: resolvedCount,
            ORPHANED: orphanedCount,
        };
    }, [comments]);

    const visibleComments = useMemo(() => {
        if (statusFilter === "ALL") return comments;
        return comments.filter((c) => c.status === statusFilter);
    }, [comments, statusFilter]);

    const canMutateStatusOrDelete = useCallback(
        (comment: AnalysisComment) => {
            if (!canEdit || isFinalized) return false;
            const isAuthor = Boolean(currentUserId && comment.authorId === currentUserId);
            return isAuthor || role === "OWNER";
        },
        [canEdit, isFinalized, currentUserId, role],
    );

    const canEditBody = useCallback(
        (comment: AnalysisComment) => {
            if (!canEdit || isFinalized) return false;
            return Boolean(currentUserId && comment.authorId === currentUserId);
        },
        [canEdit, isFinalized, currentUserId],
    );

    const handleCreateThread = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = newBody.trim();
        if (!trimmed) return;
        setSubmitting(true);
        try {
            const quote = anchorQuote.trim();
            await createCollabComment(
                analysisId,
                {
                    sectionId: selectedSectionId || "general",
                    fieldPath: pendingAnchor?.fieldPath ?? undefined,
                    anchorQuote: quote || undefined,
                    anchorStartRel: pendingAnchor?.anchorStartRel ?? undefined,
                    anchorEndRel: pendingAnchor?.anchorEndRel ?? undefined,
                    anchorEpoch: docEpoch ?? undefined,
                    body: trimmed,
                },
                token,
                authFetch,
            );
            setNewBody("");
            setAnchorQuoteOverride("");
            setSectionOverride(null);
            onClearPendingAnchor?.();
            toast.success("Review comment added");
            await loadComments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to post comment");
        } finally {
            setSubmitting(false);
        }
    };

    const handleCreateReply = async (parentThread: AnalysisComment) => {
        const trimmed = replyBody.trim();
        if (!trimmed) return;
        setBusyCommentId(parentThread.id);
        try {
            await createCollabComment(
                analysisId,
                {
                    sectionId: parentThread.sectionId,
                    fieldPath: parentThread.fieldPath ?? undefined,
                    parentId: parentThread.id,
                    body: trimmed,
                },
                token,
                authFetch,
            );
            setReplyingToId(null);
            setReplyBody("");
            await loadComments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to post reply");
        } finally {
            setBusyCommentId(null);
        }
    };

    const handleSaveEdit = async (commentId: string) => {
        const trimmed = editingBody.trim();
        if (!trimmed) return;
        setBusyCommentId(commentId);
        try {
            await updateCollabComment(analysisId, commentId, { body: trimmed }, token, authFetch);
            setEditingId(null);
            setEditingBody("");
            await loadComments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to update comment");
        } finally {
            setBusyCommentId(null);
        }
    };

    const handleToggleStatus = async (thread: AnalysisComment) => {
        const nextStatus: "OPEN" | "RESOLVED" = thread.status === "RESOLVED" ? "OPEN" : "RESOLVED";
        setBusyCommentId(thread.id);
        try {
            await updateCollabComment(analysisId, thread.id, { status: nextStatus }, token, authFetch);
            await loadComments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to update thread status");
        } finally {
            setBusyCommentId(null);
        }
    };

    const handleDelete = async (commentId: string) => {
        setBusyCommentId(commentId);
        try {
            await deleteCollabComment(analysisId, commentId, token, authFetch);
            await loadComments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to delete comment");
        } finally {
            setBusyCommentId(null);
        }
    };

    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent className="w-[420px] sm:w-[520px] p-0 flex flex-col h-full">
                <SheetHeader className="px-6 py-4 border-b shrink-0">
                    <div className="flex items-center gap-2">
                        <MessageSquare className="h-4 w-4 text-primary" />
                        <SheetTitle>Review Threads</SheetTitle>
                        <Badge variant="outline" className="text-[11px]">
                            {counts.OPEN} open
                        </Badge>
                    </div>
                    <SheetDescription>
                        Section-anchored review discussions persisted per analysis version.
                    </SheetDescription>
                </SheetHeader>

                <div className="px-6 py-2.5 border-b bg-muted/20 flex items-center gap-1.5 flex-wrap shrink-0">
                    {(["ALL", "OPEN", "RESOLVED", "ORPHANED"] as StatusFilter[]).map((key) => {
                        const active = statusFilter === key;
                        const label =
                            key === "ALL"
                                ? "All"
                                : key === "OPEN"
                                    ? "Open"
                                    : key === "RESOLVED"
                                        ? "Resolved"
                                        : "Orphaned";
                        return (
                            <Button
                                key={key}
                                type="button"
                                variant={active ? "default" : "ghost"}
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                onClick={() => setStatusFilter(key)}
                            >
                                {label} ({counts[key]})
                            </Button>
                        );
                    })}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
                    {!hasLoaded && comments.length === 0 ? (
                        <div className="flex items-center justify-center py-12 text-muted-foreground gap-2 text-sm">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Loading review threads...</span>
                        </div>
                    ) : visibleComments.length === 0 ? (
                        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                            No {statusFilter === "ALL" ? "" : `${statusFilter.toLowerCase()} `}review threads yet.
                        </div>
                    ) : (
                        visibleComments.map((thread) => {
                            const sectionName = sectionLabelMap.get(thread.sectionId) || thread.sectionId;
                            const isBusy = busyCommentId === thread.id;
                            const isEditingRoot = editingId === thread.id;
                            return (
                                <div
                                    key={thread.id}
                                    data-testid={`comment-thread-${thread.id}`}
                                    className="rounded-lg border bg-card p-3.5 space-y-2.5 shadow-xs"
                                >
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="text-sm font-medium truncate">
                                                    {thread.authorName}
                                                </span>
                                                <Badge variant="secondary" className="text-[10px] font-normal">
                                                    {sectionName}
                                                </Badge>
                                                <Badge
                                                    variant="outline"
                                                    className={`text-[10px] ${STATUS_BADGE_CLASS[thread.status]}`}
                                                >
                                                    {roleLabel(thread.status)}
                                                </Badge>
                                            </div>
                                            <p className="text-[11px] text-muted-foreground mt-0.5">
                                                {formatTimestamp(thread.createdAt)}
                                                {thread.status === "RESOLVED" && thread.resolvedByName
                                                    ? ` · Resolved by ${thread.resolvedByName}`
                                                    : ""}
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-1 shrink-0">
                                            {canMutateStatusOrDelete(thread) && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-7 px-2 text-xs"
                                                    disabled={isBusy}
                                                    onClick={() => handleToggleStatus(thread)}
                                                    title={thread.status === "RESOLVED" ? "Reopen thread" : "Resolve thread"}
                                                >
                                                    {thread.status === "RESOLVED" ? (
                                                        <>
                                                            <RotateCcw className="h-3.5 w-3.5 mr-1" />
                                                            Reopen
                                                        </>
                                                    ) : (
                                                        <>
                                                            <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                                                            Resolve
                                                        </>
                                                    )}
                                                </Button>
                                            )}
                                            {canEditBody(thread) && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon"
                                                    className="h-7 w-7"
                                                    disabled={isBusy}
                                                    aria-label="Edit comment"
                                                    onClick={() => {
                                                        setEditingId(thread.id);
                                                        setEditingBody(thread.body);
                                                    }}
                                                >
                                                    <Pencil className="h-3.5 w-3.5" />
                                                </Button>
                                            )}
                                            {canMutateStatusOrDelete(thread) && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon"
                                                    className="h-7 w-7 text-destructive hover:text-destructive"
                                                    disabled={isBusy}
                                                    aria-label="Delete comment"
                                                    onClick={() => handleDelete(thread.id)}
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </Button>
                                            )}
                                        </div>
                                    </div>

                                    {thread.status === "ORPHANED" && (
                                        <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
                                            <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                            <span>
                                                Original text anchor moved after an epoch reset. Resolve once reviewed.
                                            </span>
                                        </div>
                                    )}

                                    {thread.anchorQuote && (
                                        <blockquote className="border-l-2 border-primary/40 pl-2.5 text-xs italic text-muted-foreground">
                                            &ldquo;{thread.anchorQuote}&rdquo;
                                        </blockquote>
                                    )}

                                    {isEditingRoot ? (
                                        <div className="space-y-2">
                                            <Textarea
                                                value={editingBody}
                                                onChange={(e) => setEditingBody(e.target.value)}
                                                rows={2}
                                                className="text-sm"
                                                maxLength={2000}
                                            />
                                            <div className="flex justify-end gap-1.5">
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => {
                                                        setEditingId(null);
                                                        setEditingBody("");
                                                    }}
                                                >
                                                    Cancel
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={isBusy || !editingBody.trim()}
                                                    onClick={() => handleSaveEdit(thread.id)}
                                                >
                                                    Save
                                                </Button>
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="text-sm whitespace-pre-wrap leading-relaxed">
                                            {thread.body}
                                        </p>
                                    )}

                                    {thread.replies.length > 0 && (
                                        <div className="pl-3 border-l space-y-2 pt-1">
                                            {thread.replies.map((reply) => {
                                                const isEditingReply = editingId === reply.id;
                                                const replyBusy = busyCommentId === reply.id;
                                                return (
                                                    <div key={reply.id} className="rounded bg-muted/30 px-2.5 py-2 space-y-1">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <div className="flex items-center gap-1.5 text-xs">
                                                                <span className="font-medium">{reply.authorName}</span>
                                                                <span className="text-muted-foreground">
                                                                    {formatTimestamp(reply.createdAt)}
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center gap-0.5">
                                                                {canEditBody(reply) && (
                                                                    <Button
                                                                        type="button"
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        className="h-6 w-6"
                                                                        disabled={replyBusy}
                                                                        aria-label="Edit reply"
                                                                        onClick={() => {
                                                                            setEditingId(reply.id);
                                                                            setEditingBody(reply.body);
                                                                        }}
                                                                    >
                                                                        <Pencil className="h-3 w-3" />
                                                                    </Button>
                                                                )}
                                                                {canMutateStatusOrDelete(reply) && (
                                                                    <Button
                                                                        type="button"
                                                                        variant="ghost"
                                                                        size="icon"
                                                                        className="h-6 w-6 text-destructive hover:text-destructive"
                                                                        disabled={replyBusy}
                                                                        aria-label="Delete reply"
                                                                        onClick={() => handleDelete(reply.id)}
                                                                    >
                                                                        <Trash2 className="h-3 w-3" />
                                                                    </Button>
                                                                )}
                                                            </div>
                                                        </div>
                                                        {isEditingReply ? (
                                                            <div className="space-y-1.5">
                                                                <Textarea
                                                                    value={editingBody}
                                                                    onChange={(e) => setEditingBody(e.target.value)}
                                                                    rows={2}
                                                                    className="text-xs"
                                                                    maxLength={2000}
                                                                />
                                                                <div className="flex justify-end gap-1">
                                                                    <Button
                                                                        type="button"
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        className="h-6 text-xs"
                                                                        onClick={() => {
                                                                            setEditingId(null);
                                                                            setEditingBody("");
                                                                        }}
                                                                    >
                                                                        Cancel
                                                                    </Button>
                                                                    <Button
                                                                        type="button"
                                                                        size="sm"
                                                                        className="h-6 text-xs"
                                                                        disabled={replyBusy || !editingBody.trim()}
                                                                        onClick={() => handleSaveEdit(reply.id)}
                                                                    >
                                                                        Save
                                                                    </Button>
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <p className="text-xs whitespace-pre-wrap leading-relaxed">
                                                                {reply.body}
                                                            </p>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {canEdit && !isFinalized && (
                                        <div className="pt-0.5">
                                            {replyingToId === thread.id ? (
                                                <div className="space-y-2 pt-1">
                                                    <Textarea
                                                        placeholder="Write a reply..."
                                                        value={replyBody}
                                                        onChange={(e) => setReplyBody(e.target.value)}
                                                        rows={2}
                                                        className="text-xs"
                                                        maxLength={2000}
                                                    />
                                                    <div className="flex justify-end gap-1.5">
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            className="h-7 text-xs"
                                                            onClick={() => {
                                                                setReplyingToId(null);
                                                                setReplyBody("");
                                                            }}
                                                        >
                                                            Cancel
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            className="h-7 text-xs"
                                                            disabled={busyCommentId === thread.id || !replyBody.trim()}
                                                            onClick={() => handleCreateReply(thread)}
                                                        >
                                                            Post reply
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-6 px-2 text-xs text-muted-foreground"
                                                    onClick={() => {
                                                        setReplyingToId(thread.id);
                                                        setReplyBody("");
                                                    }}
                                                >
                                                    <Reply className="h-3 w-3 mr-1" />
                                                    Reply
                                                </Button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>

                <div className="border-t p-4 bg-background shrink-0">
                    {isFinalized ? (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                            <Lock className="h-3.5 w-3.5" />
                            <span>This finalized version is locked against new review comments.</span>
                        </div>
                    ) : !canEdit ? (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                            <Lock className="h-3.5 w-3.5" />
                            <span>Viewers can read review threads but cannot post or resolve comments.</span>
                        </div>
                    ) : (
                        <form onSubmit={handleCreateThread} className="space-y-2.5">
                            <div className="flex items-center gap-2">
                                <Select value={selectedSectionId} onValueChange={setSectionOverride}>
                                    <SelectTrigger className="h-8 text-xs flex-1" aria-label="Section">
                                        <SelectValue placeholder="Select section" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {sections.map((section) => (
                                            <SelectItem key={section.id} value={section.id}>
                                                {section.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <Input
                                value={anchorQuote}
                                onChange={(e) => setAnchorQuoteOverride(e.target.value)}
                                placeholder="Optional quoted phrase to anchor..."
                                className="h-8 text-xs"
                                maxLength={300}
                            />
                            <Textarea
                                value={newBody}
                                onChange={(e) => setNewBody(e.target.value)}
                                placeholder="Add a review comment for collaborators..."
                                rows={3}
                                className="text-sm resize-none"
                                maxLength={2000}
                            />
                            <div className="flex justify-end">
                                <Button
                                    type="submit"
                                    size="sm"
                                    disabled={submitting || !newBody.trim()}
                                    className="gap-1.5"
                                >
                                    {submitting ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                        <Send className="h-3.5 w-3.5" />
                                    )}
                                    Post comment
                                </Button>
                            </div>
                        </form>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    );
}
