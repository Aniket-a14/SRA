import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountRefundCheck } from "@/components/admin/account-refund-check";
import type { RefundCheckResult } from "@/lib/admin-api";

describe("account refund check", () => {
    it("sends the typed address, shows the answer, and does not echo the address", async () => {
        const answer: RefundCheckResult = {
            kind: "plan",
            eligible: false,
            reason: "The 14-day window ended 6 day(s) ago. Refund only where the law requires it or we charged in error.",
            firstPaymentAt: "2026-11-20T10:00:00.000Z",
            deadline: "2026-12-04T10:00:00.000Z",
            daysLeft: 0,
        };
        const onCheck = vi.fn<(email: string) => Promise<RefundCheckResult>>(async () => answer);
        render(<AccountRefundCheck onCheck={onCheck} />);
        fireEvent.change(screen.getByLabelText("Customer account email"), { target: { value: " buyer@acme.test " } });
        fireEvent.click(screen.getByRole("button", { name: /Check refund window/i }));
        await waitFor(() => expect(onCheck).toHaveBeenCalledWith("buyer@acme.test"));
        const status = await screen.findByRole("status");
        expect(status).toHaveTextContent("Plan: not refundable");
        expect(status).toHaveTextContent("6 day(s) ago");
        expect(status.textContent).not.toContain("buyer@acme.test");
    });

    it("keeps the button off until there is an address, and clears an old answer on a new check", async () => {
        const onCheck = vi
            .fn<(email: string) => Promise<RefundCheckResult>>()
            .mockResolvedValueOnce({ kind: "plan", eligible: true, reason: "Inside the 14-day window.", firstPaymentAt: "2026-12-08T10:00:00.000Z", deadline: "2026-12-22T10:00:00.000Z", daysLeft: 11 })
            .mockRejectedValueOnce(new Error("No active account with that email"));
        render(<AccountRefundCheck onCheck={onCheck} />);
        const button = screen.getByRole("button", { name: /Check refund window/i });
        expect(button).toBeDisabled();
        fireEvent.change(screen.getByLabelText("Customer account email"), { target: { value: "a@b.test" } });
        fireEvent.click(button);
        expect(await screen.findByRole("status")).toHaveTextContent("Plan: refundable");

        fireEvent.click(button);
        await waitFor(() => expect(onCheck).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    });
});
