"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { Loading } from "@/components/org/ui";

export default function OrgPoliciesCompatRedirectPage() {
    const params = useParams<{ slug: string }>();
    const router = useRouter();
    const slug = params?.slug;

    useEffect(() => {
        if (!slug) return;
        const hash = typeof window !== "undefined" ? window.location.hash : "";
        let target = `/org/${slug}/settings/security`;
        if (hash === "#shared-keys") target = `/org/${slug}/settings/keys`;
        else if (hash === "#indexing") target = `/org/${slug}/settings/servers`;
        else if (hash === "#plan") target = `/org/${slug}/settings#plan`;
        else if (hash === "#audit") target = `/org/${slug}/settings/audit`;
        router.replace(target);
    }, [slug, router]);

    return (
        <div className="p-8">
            <Loading label="Opening organization settings" />
        </div>
    );
}
