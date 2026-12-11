"use client";

import React, { useState } from "react";
import { CreditCard } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RefundAnswer } from "@/components/admin/refund-answer";
import type { RefundCheckResult } from "@/lib/admin-api";

/**
 * "Can this Pro or Team customer still have a refund?" for the person handling the request.
 * The address finds the account and is never shown back. Changes nothing; refund in Dodo.
 */
export function AccountRefundCheck({
    onCheck,
}: {
    onCheck: (email: string) => Promise<RefundCheckResult>;
}) {
    const [email, setEmail] = useState("");
    const [busy, setBusy] = useState(false);
    const [answer, setAnswer] = useState<RefundCheckResult | null>(null);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email.trim()) return;
        setBusy(true);
        setAnswer(null);
        try {
            setAnswer(await onCheck(email.trim()));
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not check the refund");
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={submit} className="space-y-2 rounded-xl border border-border p-4" aria-label="Account refund check">
            <div className="flex items-center gap-2 text-xs font-medium">
                <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                Check a refund request for a Pro or Team account
            </div>
            <p className="text-xs text-muted-foreground">
                A plan can be refunded within 14 days of its first payment. This only answers the question; refund in Dodo yourself.
            </p>
            <div className="flex gap-2">
                <Input
                    type="email"
                    required
                    aria-label="Customer account email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="the email they sign in with"
                    className="flex-1"
                />
                <Button type="submit" size="sm" variant="outline" disabled={busy || !email.trim()}>
                    Check refund window
                </Button>
            </div>
            {answer && <RefundAnswer answer={answer} />}
        </form>
    );
}
