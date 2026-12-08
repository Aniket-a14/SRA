"use client";

import React from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Redo2, Undo2, Users, Share2, Lock, CheckCircle2, RefreshCw, WifiOff } from "lucide-react";
import { cn, roleLabel } from "@/lib/utils";
import type { CollabPeer } from "@/lib/collab/collab-api";
import type { CollabSyncStatus } from "@/lib/collab/use-collab-document";
import type { ProjectRole } from "@/lib/contracts/collab";

interface CollabPresenceBarProps {
    peers: CollabPeer[];
    currentUserId?: string | null;
    syncStatus: CollabSyncStatus;
    role: ProjectRole;
    hasUnsyncedChanges?: boolean;
    canEdit: boolean;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
    onOpenShare?: () => void;
    showShare?: boolean;
}

export function CollabPresenceBar({
    peers,
    currentUserId,
    syncStatus,
    role,
    hasUnsyncedChanges = false,
    canEdit,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    onOpenShare,
    showShare = true,
}: CollabPresenceBarProps) {
    const visiblePeers = peers.slice(0, 5);
    const overflowCount = Math.max(0, peers.length - visiblePeers.length);

    const statusBadge = (() => {
        if (syncStatus === "syncing" || hasUnsyncedChanges) {
            return (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-600 border border-amber-500/20">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    <span className="hidden sm:inline">Syncing</span>
                </span>
            );
        }
        if (syncStatus === "offline") {
            return (
                <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] text-destructive border border-destructive/20">
                    <WifiOff className="h-3 w-3" />
                    <span className="hidden sm:inline">Reconnecting</span>
                </span>
            );
        }
        if (syncStatus === "finalized") {
            return (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 border border-emerald-500/20">
                    <Lock className="h-3 w-3" />
                    <span className="hidden sm:inline">Finalized</span>
                </span>
            );
        }
        if (syncStatus === "readonly" || !canEdit) {
            return (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground border border-border">
                    <Lock className="h-3 w-3" />
                    <span className="hidden sm:inline">View only</span>
                </span>
            );
        }
        return (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 border border-emerald-500/20">
                <CheckCircle2 className="h-3 w-3" />
                <span className="hidden sm:inline">Live</span>
            </span>
        );
    })();

    return (
        <div className="flex items-center gap-2">
            {statusBadge}

            {peers.length > 0 && (
                <TooltipProvider>
                    <div className="flex items-center -space-x-1.5" aria-label="Active collaborators">
                        {visiblePeers.map((peer) => {
                            const isSelf = currentUserId && peer.userId === currentUserId;
                            return (
                                <Tooltip key={`${peer.userId}:${peer.tabId}`}>
                                    <TooltipTrigger asChild>
                                        <div
                                            style={{ backgroundColor: peer.color }}
                                            className={cn(
                                                "relative flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold text-white ring-2 ring-background cursor-default select-none",
                                                peer.status === "editing" && "ring-emerald-400",
                                            )}
                                        >
                                            {peer.initials}
                                            {peer.status === "editing" && (
                                                <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-1 ring-background" />
                                            )}
                                        </div>
                                    </TooltipTrigger>
                                    <TooltipContent side="bottom" className="text-xs">
                                        <p className="font-medium">
                                            {peer.name}
                                            {isSelf ? " (You)" : ""} · {roleLabel(peer.role)}
                                        </p>
                                        <p className="text-muted-foreground">
                                            {peer.editingLabel
                                                ? `Editing: ${peer.editingLabel}`
                                                : peer.status === "away"
                                                    ? "Away"
                                                    : "Viewing"}
                                        </p>
                                    </TooltipContent>
                                </Tooltip>
                            );
                        })}
                        {overflowCount > 0 && (
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background">
                                +{overflowCount}
                            </span>
                        )}
                    </div>
                </TooltipProvider>
            )}

            {canEdit && (
                <div className="hidden sm:flex items-center gap-0.5 border-l border-foreground/10 pl-2">
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        disabled={!canUndo}
                        onClick={onUndo}
                        aria-label="Undo edit"
                        title="Undo"
                    >
                        <Undo2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        disabled={!canRedo}
                        onClick={onRedo}
                        aria-label="Redo edit"
                        title="Redo"
                    >
                        <Redo2 className="h-3.5 w-3.5" />
                    </Button>
                </div>
            )}

            {showShare && onOpenShare && (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1.5 rounded-full border-foreground/20 hover:bg-foreground/5"
                    onClick={onOpenShare}
                >
                    {role === "OWNER" ? (
                        <>
                            <Share2 className="h-3.5 w-3.5" />
                            <span>Share</span>
                        </>
                    ) : (
                        <>
                            <Users className="h-3.5 w-3.5" />
                            <span>Team</span>
                        </>
                    )}
                </Button>
            )}
        </div>
    );
}
