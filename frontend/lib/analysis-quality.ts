export interface QualityAuditSummary {
    score?: number;
    status?: string;
    issues?: string[];
    deterministicFindings?: Array<string | { issue?: string }>;
}

export interface AnalysisQualitySubject {
    status?: string | null;
    resultQuality?: string | null;
    qualityGateStatus?: string | null;
    needsWorkReasons?: string[] | null;
    qualityAudit?: QualityAuditSummary | null;
    metadata?: Record<string, unknown> | null;
    resultJson?: {
        qualityAudit?: QualityAuditSummary | null;
        metadata?: Record<string, unknown> | null;
        benchmarks?: { qualityAudit?: QualityAuditSummary | null } | null;
    } | null;
}

export interface AnalysisQualityState {
    isNeedsWork: boolean;
    isPartial: boolean;
    qualityScore: number | null;
    reasons: string[];
    label: string;
}

function collectReasons(subject?: AnalysisQualitySubject | null, qualityAudit?: QualityAuditSummary | null): string[] {
    const reasons: string[] = [];
    const seen = new Set<string>();
    const push = (raw: unknown) => {
        if (typeof raw !== "string") return;
        const cleaned = raw.replace(/\s+/g, " ").trim();
        if (!cleaned) return;
        const key = cleaned.toLowerCase();
        if (seen.has(key) || reasons.length >= 6) return;
        seen.add(key);
        reasons.push(cleaned);
    };

    const meta = (subject?.metadata || {}) as Record<string, unknown>;
    if (Array.isArray(subject?.needsWorkReasons)) subject.needsWorkReasons.forEach(push);
    if (Array.isArray(meta.needsWorkReasons)) meta.needsWorkReasons.forEach(push);
    if (Array.isArray(qualityAudit?.issues)) qualityAudit.issues.forEach(push);
    if (Array.isArray(qualityAudit?.deterministicFindings)) {
        qualityAudit.deterministicFindings.forEach((f) => push(typeof f === "string" ? f : f?.issue));
    }

    const score = typeof qualityAudit?.score === "number" ? qualityAudit.score : null;
    if (score !== null && Number.isFinite(score) && score < 85 && reasons.length < 6) {
        push(`Quality score ${Math.round(score)}/100 is below the 85 approval threshold.`);
    }

    return reasons;
}

export function getAnalysisQualityState(subject?: AnalysisQualitySubject | null): AnalysisQualityState {
    const status = (subject?.status || "").toUpperCase();
    const resultQuality = (subject?.resultQuality || "").toUpperCase();
    const meta = (subject?.metadata || {}) as Record<string, unknown>;
    const resultMeta = (subject?.resultJson?.metadata || {}) as Record<string, unknown>;
    const qualityAudit =
        (subject?.qualityAudit as QualityAuditSummary | undefined) ||
        (subject?.resultJson?.qualityAudit as QualityAuditSummary | undefined) ||
        (meta.qualityAudit as QualityAuditSummary | undefined) ||
        (resultMeta.qualityAudit as QualityAuditSummary | undefined) ||
        (subject?.resultJson?.benchmarks?.qualityAudit as QualityAuditSummary | undefined) ||
        null;

    const gateStatus = String(
        subject?.qualityGateStatus ||
            meta.qualityGateStatus ||
            qualityAudit?.status ||
            ""
    ).toUpperCase();

    const isNeedsWork = status === "COMPLETED" && gateStatus === "NEEDS_WORK";
    const isPartial = !isNeedsWork && resultQuality === "PARTIAL";
    const qualityScore = typeof qualityAudit?.score === "number" ? qualityAudit.score : null;
    const reasons = isNeedsWork ? collectReasons(subject, qualityAudit) : [];

    let label = "Complete";
    if (status === "FAILED") {
        label = resultQuality === "PARTIAL" ? "Failed · partial draft" : "Failed";
    } else if (["PENDING", "IN_PROGRESS", "QUEUED"].includes(status)) {
        label = "In progress";
    } else if (isNeedsWork) {
        label = "Needs work";
    } else if (isPartial) {
        label = "Partial";
    }

    return { isNeedsWork, isPartial, qualityScore, reasons, label };
}
