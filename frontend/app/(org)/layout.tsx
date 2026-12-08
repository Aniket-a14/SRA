import type { ReactNode } from "react";
import { headers } from "next/headers";

export default async function OrgPortalGroupLayout({ children }: { children: ReactNode }) {
    // Subscribe to dynamic request context so CSP nonces in proxy.ts apply to all /org routes.
    await headers();
    return children;
}
