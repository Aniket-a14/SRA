"use client";

import React from "react";
import Link from "next/link";
import { Notice } from "@/components/org/ui";

/** Shown to Personal accounts where a suite would be created. The server enforces the same rule. */
export function SuitePlanNotice() {
    return (
        <Notice tone="warning" role="note">
            <p className="font-medium">Document suites are on Pro, Team and Organization.</p>
            <p className="mt-1">
                The Personal plan writes one specification at a time. Upgrade to Pro to generate a URS, FRS and design
                documents together, linked by requirement.{" "}
                <Link href="/settings/upgrade?plan=pro" className="underline underline-offset-2">See Pro</Link>
            </p>
        </Notice>
    );
}
