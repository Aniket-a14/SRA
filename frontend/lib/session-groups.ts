export interface Session {
    id: string
    userAgent: string | null
    ipAddress: string | null
    location: string | null
    isCurrent?: boolean
    lastUsedAt: string
    createdAt: string
    expiresAt: string
}

export interface SessionGroup {
    key: string
    userAgent: string | null
    ipAddress: string | null
    location: string | null
    isCurrent: boolean
    lastUsedAt: string
    sessions: Session[]
}

/**
 * One entry per browser and address.
 *
 * The server keeps a row per sign-in, and two rows with the same browser and address are
 * indistinguishable to the person reading them. They are folded here for display only: the
 * server cannot tell a repeat sign-in from a second identical machine, so it ends neither.
 */
export function groupSessions(sessions: Session[]): SessionGroup[] {
    const groups = new Map<string, SessionGroup>()

    for (const session of sessions) {
        const key = JSON.stringify([session.userAgent, session.ipAddress])
        const group = groups.get(key)
        if (!group) {
            groups.set(key, {
                key,
                userAgent: session.userAgent,
                ipAddress: session.ipAddress,
                location: session.location,
                isCurrent: Boolean(session.isCurrent),
                lastUsedAt: session.lastUsedAt,
                sessions: [session],
            })
            continue
        }
        group.sessions.push(session)
        group.isCurrent ||= Boolean(session.isCurrent)
        if (new Date(session.lastUsedAt) > new Date(group.lastUsedAt)) group.lastUsedAt = session.lastUsedAt
    }

    return [...groups.values()].sort((a, b) =>
        Number(b.isCurrent) - Number(a.isCurrent)
        || new Date(b.lastUsedAt).getTime() - new Date(a.lastUsedAt).getTime())
}
