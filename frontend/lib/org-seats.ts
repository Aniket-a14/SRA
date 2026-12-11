/**
 * Organization headcount. Read-only Auditors are free viewers: they never use one of the paid
 * people seats, and have an allowance of their own. Members plus open invites, like the server.
 */
export const ORG_VIEWER_CAP = 30
export const ORG_VIEWER_ROLE = "AUDITOR"

export function countOrgHeadcount(
    members: ReadonlyArray<{ role?: string }> = [],
    invites: ReadonlyArray<{ role?: string }> = []
): { people: number; viewers: number } {
    const all = [...members, ...invites]
    const viewers = all.filter((m) => m.role === ORG_VIEWER_ROLE).length
    return { people: all.length - viewers, viewers }
}
