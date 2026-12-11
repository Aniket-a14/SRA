import React from "react";
import type { RefundCheckResult } from "@/lib/admin-api";

/** What the refund check found. Plain words, with the dates ops need to decide. */
export function RefundAnswer({ answer }: { answer: RefundCheckResult }) {
    return (
        <div role="status" className="rounded-lg border border-border bg-muted/40 p-2 text-xs">
            <div className="font-medium">
                {answer.kind === "plan" ? "Plan" : "Setup fee"}: {answer.eligible ? "refundable" : "not refundable"}
            </div>
            <div className="text-muted-foreground">{answer.reason}</div>
            {answer.kind === "plan" && answer.deadline && (
                <div className="text-muted-foreground">
                    First payment {answer.firstPaymentAt ? new Date(answer.firstPaymentAt).toLocaleString() : "unknown"}. Window ends {new Date(answer.deadline).toLocaleString()}.
                </div>
            )}
        </div>
    );
}
