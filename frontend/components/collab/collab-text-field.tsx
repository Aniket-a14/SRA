"use client";

import React, { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { applyTextDiffToYText } from "@/lib/contracts/collab";
import { COLLAB_LOCAL_ORIGIN } from "@/lib/collab/use-collab-document";

interface BaseCollabFieldProps {
    yText?: Y.Text | null;
    fallbackValue?: string;
    onFallbackChange?: (nextValue: string) => void;
    disabled?: boolean;
    placeholder?: string;
    className?: string;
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
        relStartRef.current = Y.createRelativePositionFromTypeIndex(yText, Math.max(0, Math.min(start, len)));
        relEndRef.current = Y.createRelativePositionFromTypeIndex(yText, Math.max(0, Math.min(end, len)));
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

    if (as === "input") {
        return <Input ref={inputRef} {...sharedEvents} />;
    }
    return <Textarea ref={textareaRef} rows={rows} {...sharedEvents} />;
}

export function CollabInput(props: BaseCollabFieldProps) {
    return <CollabField as="input" {...props} />;
}

export function CollabTextarea(props: BaseCollabFieldProps & { rows?: number }) {
    return <CollabField as="textarea" {...props} />;
}
