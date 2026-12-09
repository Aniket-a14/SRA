"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loading, secondaryActionClass } from "@/components/org/ui";
import { SuiteNewForm } from "@/components/suites/suite-new-form";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { fetchProjects } from "@/lib/projects-api";
import { useWorkspace } from "@/lib/workspace-context";
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style";
import type { Project } from "@/types/project";

function PersonalNewSuiteInner() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { token } = useAuth();
    const authFetch = useAuthFetch();
    const { teams, activeTeamId } = useWorkspace();
    const [projects, setProjects] = useState<Project[]>([]);
    const initialProjectId = searchParams.get("projectId") || "";
    const initialTeamId = searchParams.get("teamId") || activeTeamId || "";

    useEffect(() => {
        if (!token) return;
        let cancelled = false;
        fetchProjects(token, authFetch, { teamId: initialTeamId || null })
            .then((list) => { if (!cancelled) setProjects(list); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [token, authFetch, initialTeamId]);

    return (
        <div className={PAGE_CONTAINER}>
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
                <div>
                    <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
                        Interconnected Specifications
                    </p>
                    <h1 className={`${PAGE_TITLE} mt-1`}>New Document Suite</h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Choose a lifecycle blueprint and one system brief to generate linked specs automatically.
                    </p>
                </div>
                <Button asChild variant="outline" className={secondaryActionClass}>
                    <Link href="/suites">
                        <ArrowLeft className="h-4 w-4" /> All suites
                    </Link>
                </Button>
            </div>

            <div className="max-w-3xl">
                <SuiteNewForm
                    initialProjectId={initialProjectId}
                    initialTeamId={initialTeamId}
                    projects={projects}
                    teams={teams}
                    cancelHref="/suites"
                    onCreated={(suiteId) => router.push(`/suites/${suiteId}`)}
                />
            </div>
        </div>
    );
}

export default function PersonalNewSuitePage() {
    return (
        <Suspense fallback={<Loading label="Loading suite builder" />}>
            <PersonalNewSuiteInner />
        </Suspense>
    );
}
