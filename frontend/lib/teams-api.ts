import { handleResponse } from "@/lib/api-response";
import type { Project } from "@/types/project";
import type { TeamDetail, TeamInvite, TeamMember, TeamRole, TeamSummary } from "@/types/team";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;
export type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchTeams(token: string, authFetch: AuthFetch = fetch): Promise<TeamSummary[]> {
    const res = await authFetch(`${BACKEND_URL}/teams`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
    const json = await res.json();
    const data = json.data || json;
    return Array.isArray(data) ? data : [];
}

export async function createTeam(
    token: string,
    payload: { name: string; description?: string | null },
    authFetch: AuthFetch = fetch,
): Promise<TeamSummary> {
    const res = await authFetch(`${BACKEND_URL}/teams`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function fetchTeam(token: string, teamId: string, authFetch: AuthFetch = fetch): Promise<TeamDetail> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function updateTeam(
    token: string,
    teamId: string,
    payload: { name?: string; description?: string | null },
    authFetch: AuthFetch = fetch,
): Promise<TeamSummary> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}`, {
        method: "PUT",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function deleteTeam(token: string, teamId: string, authFetch: AuthFetch = fetch): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
}

export async function createTeamInvite(
    token: string,
    teamId: string,
    payload: { role?: Exclude<TeamRole, "OWNER">; email?: string; expiresInDays?: number },
    authFetch: AuthFetch = fetch,
): Promise<{ invite: TeamInvite; inviteUrl: string }> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/invites`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function acceptTeamInvite(
    token: string,
    inviteToken: string,
    authFetch: AuthFetch = fetch,
): Promise<{ teamId: string; teamName: string; slug: string; role: TeamRole; alreadyMember: boolean }> {
    const res = await authFetch(`${BACKEND_URL}/teams/invites/accept`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ token: inviteToken }),
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function revokeTeamInvite(
    token: string,
    teamId: string,
    inviteId: string,
    authFetch: AuthFetch = fetch,
): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/invites/${inviteId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
}

export async function updateTeamMemberRole(
    token: string,
    teamId: string,
    memberId: string,
    role: Exclude<TeamRole, "OWNER">,
    authFetch: AuthFetch = fetch,
): Promise<TeamMember> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/members/${memberId}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role }),
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function removeTeamMember(
    token: string,
    teamId: string,
    memberId: string,
    authFetch: AuthFetch = fetch,
): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/members/${memberId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
}

export async function leaveTeam(token: string, teamId: string, authFetch: AuthFetch = fetch): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/leave`, {
        method: "POST",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
}

export async function attachProjectToTeam(
    token: string,
    teamId: string,
    projectId: string,
    expectedTeamId?: string | null,
    authFetch: AuthFetch = fetch,
): Promise<Project> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/projects`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
            projectId,
            ...(expectedTeamId !== undefined ? { expectedTeamId } : {}),
        }),
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function detachProjectFromTeam(
    token: string,
    teamId: string,
    projectId: string,
    authFetch: AuthFetch = fetch,
): Promise<Project> {
    const res = await authFetch(`${BACKEND_URL}/teams/${teamId}/projects/${projectId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}
