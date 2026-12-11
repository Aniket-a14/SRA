import type { OrganizationRecord } from "@/types/organization"

/**
 * One description of an organization's dedicated indexing server (the add-on we run for them),
 * shared by Billing, the setup wizard and Servers & indexing so all three say the same thing.
 *
 * - none:       no dedicated server on the plan.
 * - setting_up: bought, and our team is setting it up (usually 24-48 hours).
 * - ready:      set up: its address is saved, or our team marked it set up.
 */
export type DedicatedServerPhase = "none" | "setting_up" | "ready"

export interface DedicatedServerView {
    owned: boolean
    phase: DedicatedServerPhase
    regionLabel: string | null
    /** True when search by meaning currently goes to the dedicated server. */
    inUse: boolean
    /** One sentence for the owner. Empty when there is no server. */
    text: string
}

const REGION_LABELS: Record<string, string> = { US: "US", INDIA: "India", EU: "EU", APAC: "Asia-Pacific" }

const formatDate = (value: string) => {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(date)
}

export function describeDedicatedServer(
    organization: Pick<OrganizationRecord, "billing" | "policies"> | null | undefined
): DedicatedServerView {
    const status = organization?.billing?.status
    const region = status === "CANCELED" || status === "TRIALING" ? null : organization?.billing?.dedicatedServerRegion || null
    if (!region) return { owned: false, phase: "none", regionLabel: null, inUse: false, text: "" }

    const label = REGION_LABELS[region] || region
    const embeddings = organization?.policies?.embeddings
    const hasAddress = Boolean(embeddings?.opsManagedTeiUrl)
    // Our team can mark the server as set up before its address is saved.
    const markedReady = Boolean(embeddings?.serverReadyAt)

    if (!hasAddress && markedReady) {
        return {
            owned: true,
            phase: "ready",
            regionLabel: label,
            inUse: false,
            text: `Your dedicated indexing server in ${label} is set up. Search switches to it as soon as our team connects it to your workspace.`,
        }
    }

    if (hasAddress) {
        const inUse = embeddings?.mode === "zero_third_party_tei"
        return {
            owned: true,
            phase: "ready",
            regionLabel: label,
            inUse,
            text: inUse
                ? `Your dedicated indexing server in ${label} is set up and in use.`
                : `Your dedicated indexing server in ${label} is set up. Choose "Private indexing server" under Servers & indexing to use it.`,
        }
    }

    const ready = organization?.billing?.estimatedReadyAt ? formatDate(organization.billing.estimatedReadyAt) : null
    return {
        owned: true,
        phase: "setting_up",
        regionLabel: label,
        inUse: false,
        text: ready
            ? `Your dedicated indexing server in ${label} is being set up. We expect it to be ready by ${ready}. Until then, search uses keywords only.`
            : `Your dedicated indexing server in ${label} is being set up by our team, usually within 24-48 hours. Until then, search uses keywords only.`,
    }
}

/** Where each job lives, so every page links to the same place. */
export const orgBillingHref = (slug: string) => `/org/${encodeURIComponent(slug)}/settings#billing`
export const orgServersHref = (slug: string) => `/org/${encodeURIComponent(slug)}/settings/servers`

/**
 * Saving the setup preferences needs no one on our side, so every organization saves directly: they
 * apply at once, with no contact email and no 24-48h request. Only an organization we run by hand
 * (MANUAL) still sends a request, because for it our team does the work. The server makes the same
 * call from billing.
 */
export function savesSetupDirectly(organization: Pick<OrganizationRecord, "billing"> | null | undefined): boolean {
    return organization?.billing?.status !== "MANUAL"
}
