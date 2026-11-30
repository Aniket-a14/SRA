import { Project, ProjectMembersResponse, ProjectInvite, ProjectMember, PromptSettings } from "@/types/project";
import { handleResponse } from "@/lib/api-response";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;
type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchProjects(
    token: string,
    authFetch: AuthFetch = fetch,
    options: { teamId?: string | null } = {},
): Promise<Project[]> {
    const qs = new URLSearchParams();
    if (options.teamId) qs.set("teamId", options.teamId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const res = await authFetch(`${BACKEND_URL}/projects${suffix}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
    const json = await res.json();
    const data = json.data || json;
    // Ensure we always return an array
    return Array.isArray(data) ? data : [];
}

export async function fetchProject(token: string, id: string, authFetch: AuthFetch = fetch): Promise<Project> {
    const res = await authFetch(`${BACKEND_URL}/projects/${id}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function createProject(
    token: string,
    data: { name: string; description?: string; teamId?: string | null },
    authFetch: AuthFetch = fetch,
): Promise<Project> {
    const res = await authFetch(`${BACKEND_URL}/projects`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(data)
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function updateProject(
    token: string,
    id: string,
    data: {
        name?: string;
        description?: string;
        settings?: PromptSettings;
        teamId?: string | null;
        expectedTeamId?: string | null;
    },
    authFetch: AuthFetch = fetch,
): Promise<Project> {
    const res = await authFetch(`${BACKEND_URL}/projects/${id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(data)
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function deleteProject(token: string, id: string, authFetch: AuthFetch = fetch): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/projects/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
            Authorization: `Bearer ${token}`
        }
    });
    await handleResponse(res);
}

export async function fetchProjectMembers(token: string, projectId: string, authFetch: AuthFetch = fetch): Promise<ProjectMembersResponse> {
    const res = await authFetch(`${BACKEND_URL}/projects/${projectId}/members`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function createProjectInvite(
    token: string,
    projectId: string,
    payload: { role?: "EDITOR" | "VIEWER"; email?: string; expiresInDays?: number },
    authFetch: AuthFetch = fetch
): Promise<{ invite: ProjectInvite; inviteUrl: string }> {
    const res = await authFetch(`${BACKEND_URL}/projects/${projectId}/invites`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function acceptProjectInvite(
    token: string,
    inviteToken: string,
    authFetch: AuthFetch = fetch
): Promise<{ projectId: string; projectName: string; role: string; alreadyMember: boolean }> {
    const res = await authFetch(`${BACKEND_URL}/projects/invites/accept`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ token: inviteToken })
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function revokeProjectInvite(token: string, projectId: string, inviteId: string, authFetch: AuthFetch = fetch): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/projects/${projectId}/invites/${inviteId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
}

export async function updateProjectMemberRole(
    token: string,
    projectId: string,
    memberId: string,
    role: "EDITOR" | "VIEWER",
    authFetch: AuthFetch = fetch
): Promise<ProjectMember> {
    const res = await authFetch(`${BACKEND_URL}/projects/${projectId}/members/${memberId}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ role })
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function removeProjectMember(token: string, projectId: string, memberId: string, authFetch: AuthFetch = fetch): Promise<void> {
    const res = await authFetch(`${BACKEND_URL}/projects/${projectId}/members/${memberId}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
}
