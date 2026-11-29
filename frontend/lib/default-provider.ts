import { buildModelOptions, type AiProviderEnum } from "@/lib/models";

interface ProviderKeySummary {
    provider: AiProviderEnum;
    isActive: boolean;
    availableModels?: { id: string; label: string }[] | null;
}

export interface ProviderModelSettings {
    modelProvider?: string;
    modelName?: string;
}

/**
 * Resolve a valid BYOK provider/model selection when an ad-hoc AI action
 * (DFD generation, diagram repair) is triggered outside a pre-configured form.
 */
export async function resolveDefaultProviderSettings(
    authFetch: (url: string, init?: RequestInit) => Promise<Response>,
    explicit?: ProviderModelSettings
): Promise<ProviderModelSettings | undefined> {
    if (explicit?.modelProvider && (explicit.modelProvider.toUpperCase() === "GEMINI" || explicit.modelName)) {
        return explicit;
    }

    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL;
    if (!backendUrl) return explicit;

    try {
        const res = await authFetch(`${backendUrl}/settings/provider-keys`);
        if (!res.ok) return explicit;
        const json = await res.json();
        const keys = (json.data || json) as ProviderKeySummary[];
        const active = Array.isArray(keys) ? keys.filter((k) => k.isActive) : [];
        if (active.length === 0) return explicit;
        const options = buildModelOptions(active);
        const first = options[0];
        if (first) {
            return { modelProvider: first.provider, modelName: first.value };
        }
        return explicit;
    } catch {
        return explicit;
    }
}
