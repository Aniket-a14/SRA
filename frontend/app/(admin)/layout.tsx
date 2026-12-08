import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { NOINDEX_ROBOTS } from "@/lib/seo";

export const metadata: Metadata = {
    title: "Super Admin Portal",
    robots: NOINDEX_ROBOTS,
};

export default async function SuperAdminGroupLayout({ children }: { children: ReactNode }) {
    // Ensure per-request CSP nonces apply to /admin routes cleanly.
    await headers();
    return <>{children}</>;
}
