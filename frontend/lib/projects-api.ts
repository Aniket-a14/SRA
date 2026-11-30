import { Project, PromptSettings } from "@/types/project";
import { handleResponse } from "@/lib/api-response";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;
type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function fetchProjects(token: string, authFetch: AuthFetch = fetch): Promise<Project[]> {
    const res = await authFetch(`${BACKEND_URL}/projects`, {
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

export async function createProject(token: string, data: { name: string; description?: string }, authFetch: AuthFetch = fetch): Promise<Project> {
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

export async function updateProject(token: string, id: string, data: { name?: string; description?: string; settings?: PromptSettings }, authFetch: AuthFetch = fetch): Promise<Project> {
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
