/**
 * What belongs to the selected workspace. Personal and each team show only their own projects
 * and documents; organization projects that no team holds belong to the organization portal.
 */
export interface ScopedProject {
    id: string
    teamId?: string | null
    organizationId?: string | null
}

export function studioProjects<P extends ScopedProject>(projects: P[]): P[] {
    return projects.filter((project) => project.teamId || !project.organizationId)
}

export function projectsInWorkspace<P extends ScopedProject>(projects: P[], teamId: string | null): P[] {
    return studioProjects(projects).filter((project) => (teamId ? project.teamId === teamId : !project.teamId))
}

export function analysesInWorkspace<A extends { projectId?: string | null }>(
    analyses: A[],
    projects: ScopedProject[],
    teamId: string | null
): A[] {
    const ids = new Set(projectsInWorkspace(projects, teamId).map((project) => project.id))
    return analyses.filter((analysis) => (analysis.projectId ? ids.has(analysis.projectId) : !teamId))
}
