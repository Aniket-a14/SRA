/**
 * A session is either the personal/team studio or the organization portal, never both. Which
 * one is decided by where sign-in (or accepting an invite) lands, and there is no switch
 * inside the app. The server still enforces membership on every organization request; this
 * only keeps the two sides of the interface apart.
 */
import { useSyncExternalStore } from "react"

export type AccountMode = "studio" | "organization"

const MODE_KEY = "sra:accountMode"
const ORG_KEY = "sra:lastOrgSlug"
const CHANGE_EVENT = "sra:accountMode"

function read(key: string): string | null {
    if (typeof window === "undefined") return null
    try {
        return window.localStorage.getItem(key)
    } catch {
        return null
    }
}

function write(key: string, value: string) {
    if (typeof window === "undefined") return
    try {
        window.localStorage.setItem(key, value)
    } catch {
        // Storage is blocked: the mode stays unknown and pages fall back to the studio.
    }
}

export const isOrganizationPath = (path: string) => /^\/org($|[/?#])/.test(path)

export const modeForDestination = (path: string): AccountMode =>
    isOrganizationPath(path) ? "organization" : "studio"

export function readAccountMode(): AccountMode | null {
    const value = read(MODE_KEY)
    return value === "studio" || value === "organization" ? value : null
}

export function writeAccountMode(mode: AccountMode) {
    if (readAccountMode() === mode) return
    write(MODE_KEY, mode)
    if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function clearAccountMode() {
    if (typeof window === "undefined") return
    try {
        window.localStorage.removeItem(MODE_KEY)
    } catch {
        return
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
}

export const readLastOrgSlug = () => read(ORG_KEY)
export const writeLastOrgSlug = (slug: string) => write(ORG_KEY, slug)

function subscribe(onChange: () => void) {
    window.addEventListener(CHANGE_EVENT, onChange)
    window.addEventListener("storage", onChange)
    return () => {
        window.removeEventListener(CHANGE_EVENT, onChange)
        window.removeEventListener("storage", onChange)
    }
}

export function useAccountMode(): AccountMode | null {
    return useSyncExternalStore(subscribe, readAccountMode, () => null)
}

export interface WorkspaceCapabilitiesLike {
    hasPersonalWorkspace?: boolean
    orgCount?: number
    isSuperAdmin?: boolean
}

export function isOrgOnlyAccount(capabilities?: WorkspaceCapabilitiesLike | null): boolean {
    if (!capabilities) return false
    return capabilities.hasPersonalWorkspace === false && !capabilities.isSuperAdmin
}

export function canSwitchToOrganizations(capabilities?: WorkspaceCapabilitiesLike | null): boolean {
    if (!capabilities) return false
    return Boolean((capabilities.orgCount ?? 0) > 0 || capabilities.isSuperAdmin)
}

export type OrganizationModeRoute =
    /** A page the portal relies on, drawn inside the organization frame. */
    | { kind: "frame" }
    /** Accepting a team or project invite moves the session to the studio. */
    | { kind: "studio" }
    | { kind: "redirect"; to: string }

/** What a studio URL means for a session that is in the organization portal. */
export function organizationModeRoute(pathname: string, search: string, slug: string | null): OrganizationModeRoute {
    const home = slug ? `/org/${slug}` : "/org"
    const section = (name: string) => ({ kind: "redirect" as const, to: slug ? `${home}/${name}` : home })

    if (pathname === "/teams/invite" || pathname === "/projects/invite") return { kind: "studio" }
    if (pathname === "/settings" || pathname === "/analysis/compare") return { kind: "frame" }
    if (pathname === "/analysis/new") {
        // Without a target the new document would be created in the personal workspace.
        const params = new URLSearchParams(search)
        return params.get("projectId") || params.get("organizationId") ? { kind: "frame" } : section("teams")
    }
    if (pathname === "/analysis") return section("documents")
    if (/^\/(analysis|projects)\/[^/]+$/.test(pathname)) return { kind: "frame" }
    return section("teams")
}
