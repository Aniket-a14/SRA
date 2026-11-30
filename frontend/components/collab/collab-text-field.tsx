"use client";

import React, { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { applyTextDiffToYText, base64ToUint8, uint8ToBase64 } from "@/lib/contracts/collab";
import { COLLAB_LOCAL_ORIGIN, type CollabCursorSelection } from "@/lib/collab/use-collab-document";
import type { CollabPeer } from "@/lib/collab/collab-api";

interface BaseCollabFieldProps {
    yText?: Y.Text | null;
    fallbackValue?: string;
    onFallbackChange?: (nextValue: string) => void;
    disabled?: boolean;
    placeholder?: string;
    className?: string;
    fieldPath?: string;
    remotePeers?: CollabPeer[];
    onCursorChange?: (cursor: CollabCursorSelection | null) => void;
    onFocus?: () => void;
    onBlur?: () => void;
    "aria-label"?: string;
}

function CollabField({
    as,
    yText,
    fallbackValue = "",
    onFallbackChange,
    disabled,
    placeholder,
    className,
    fieldPath,
    remotePeers,
    onCursorChange,
    onFocus,
    onBlur,
    rows = 3,
    "aria-label": ariaLabel,
}: BaseCollabFieldProps & { as: "input" | "textarea"; rows?: number }) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const composingRef = useRef(false);
    const relStartRef = useRef<Y.RelativePosition | null>(null);
    const relEndRef = useRef<Y.RelativePosition | null>(null);

    const [value, setValue] = useState<string>(() => (yText ? yText.toString() : fallbackValue));

    useEffect(() => {
        if (!yText) {
            Promise.resolve().then(() => setValue(fallbackValue));
            return;
        }
        Promise.resolve().then(() => setValue(yText.toString()));

        const observer = (event: Y.YTextEvent) => {
            const next = yText.toString();
            setValue(next);

            const el = as === "input" ? inputRef.current : textareaRef.current;
            const doc = yText.doc;
            if (
                event.transaction.origin !== COLLAB_LOCAL_ORIGIN &&
                el &&
                doc &&
                document.activeElement === el &&
                relStartRef.current
            ) {
                const startAbs = Y.createAbsolutePositionFromRelativePosition(relStartRef.current, doc);
                const endAbs = relEndRef.current
                    ? Y.createAbsolutePositionFromRelativePosition(relEndRef.current, doc)
                    : startAbs;
                if (startAbs) {
                    const maxLen = next.length;
                    const s = Math.max(0, Math.min(startAbs.index, maxLen));
                    const e = Math.max(s, Math.min(endAbs ? endAbs.index : s, maxLen));
                    requestAnimationFrame(() => {
                        try {
                            el.setSelectionRange(s, e);
                        } catch {
                            // Element may have unmounted or lost focus.
                        }
                    });
                }
            }
        };

        yText.observe(observer);
        return () => {
            yText.unobserve(observer);
        };
    }, [as, yText, fallbackValue]);

    const captureCaretRelativePos = () => {
        const el = as === "input" ? inputRef.current : textareaRef.current;
        if (!el || !yText) return;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? start;
        const len = yText.length;
        const relStart = Y.createRelativePositionFromTypeIndex(yText, Math.max(0, Math.min(start, len)));
        const relEnd = Y.createRelativePositionFromTypeIndex(yText, Math.max(0, Math.min(end, len)));
        relStartRef.current = relStart;
        relEndRef.current = relEnd;
        if (fieldPath && onCursorChange) {
            onCursorChange({
                fieldPath,
                selectionStartRelBase64: uint8ToBase64(Y.encodeRelativePosition(relStart)),
                selectionEndRelBase64: uint8ToBase64(Y.encodeRelativePosition(relEnd)),
            });
        }
    };

    const commitText = (next: string) => {
        if (yText && yText.doc) {
            applyTextDiffToYText(yText.doc, yText, next, COLLAB_LOCAL_ORIGIN);
            captureCaretRelativePos();
        } else {
            onFallbackChange?.(next);
        }
    };

    const sharedEvents = {
        value,
        disabled,
        placeholder,
        className,
        "aria-label": ariaLabel,
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            const next = e.target.value;
            setValue(next);
            if (composingRef.current) return;
            commitText(next);
        },
        onCompositionStart: () => {
            composingRef.current = true;
        },
        onCompositionEnd: (e: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
            composingRef.current = false;
            const next = e.currentTarget.value;
            setValue(next);
            commitText(next);
        },
        onSelect: captureCaretRelativePos,
        onKeyUp: captureCaretRelativePos,
        onMouseUp: captureCaretRelativePos,
        onFocus: () => {
            captureCaretRelativePos();
            onFocus?.();
        },
        onBlur,
    };

    const activeFieldPeers = (fieldPath && remotePeers)
        ? remotePeers.filter((p) => p.fieldPath === fieldPath && p.status === "editing")
        : [];

    const renderFieldElement = () =>
        as === "input"
            ? <Input ref={inputRef} {...sharedEvents} />
            : <Textarea ref={textareaRef} rows={rows} {...sharedEvents} />;

    if (activeFieldPeers.length === 0) {
        return renderFieldElement();
    }

    return (
        <div className="relative space-y-1">
            <div className="flex flex-wrap items-center gap-1 justify-end">
                {activeFieldPeers.map((peer) => {
                    let caretHint = "";
                    if (peer.selectionStartRelBase64 && yText?.doc) {
                        try {
                            const rel = Y.decodeRelativePosition(base64ToUint8(peer.selectionStartRelBase64));
                            const abs = Y.createAbsolutePositionFromRelativePosition(rel, yText.doc);
                            if (abs) caretHint = ` :${abs.index + 1}`;
                        } catch {
                            // Ignore malformed remote cursor encoding
                        }
                    }
                    return (
                        <span
                            key={`${peer.userId}:${peer.tabId}`}
                            style={{ borderColor: peer.color, color: peer.color }}
                            className="inline-flex items-center gap-1 rounded border bg-background px-1.5 py-0.5 text-[10px] font-medium"
                        >
                            <span style={{ backgroundColor: peer.color }} className="h-1.5 w-1.5 rounded-full animate-pulse" />
                            {peer.name}{caretHint}
                        </span>
                    );
                })}
            </div>
            {renderFieldElement()}
        </div>
    );
}

export function CollabInput(props: BaseCollabFieldProps) {
    return <CollabField as="input" {...props} />;
}

export function CollabTextarea(props: BaseCollabFieldProps & { rows?: number }) {
    return <CollabField as="textarea" {...props} />;
}
