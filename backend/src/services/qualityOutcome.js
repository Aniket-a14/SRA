/**
 * Strip heavy or internal worker-control keys before returning analysis metadata to clients.
 */
export const stripInternalAnalysisMetadata = (metadata = {}) => {
    if (!metadata || typeof metadata !== 'object') return {};
    const {
        checkpoint: _omitCheckpoint,
        workerDispatchId: _omitDispatchId,
        workerDispatchClaimed: _omitClaimed,
        workerExecutionToken: _omitExecToken,
        checkpointStage: _omitStage,
        checkpointRetryUsed: _omitRetryUsed,
        ...slimMeta
    } = metadata;
    return slimMeta;
};

/**
 * Derive the persisted resultQuality, qualityGateStatus, and concise user-facing reasons
 * from a completed run's qualityAudit and finalIndustryAudit.
 */
export const buildQualityOutcome = (qualityAudit = null, finalIndustryAudit = null) => {
    const auditStatus = qualityAudit?.status || finalIndustryAudit?.status || null;
    const isNeedsWork = qualityAudit?.status === 'NEEDS_WORK' || finalIndustryAudit?.status === 'NEEDS_WORK';

    if (!isNeedsWork) {
        return {
            isNeedsWork: false,
            resultQuality: 'FULL',
            qualityGateStatus: auditStatus || 'PASSED',
            needsWorkReasons: []
        };
    }

    const reasons = [];
    const seen = new Set();
    const pushReason = (raw) => {
        if (typeof raw !== 'string') return;
        const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 240);
        if (!cleaned) return;
        const key = cleaned.toLowerCase();
        if (seen.has(key) || reasons.length >= 6) return;
        seen.add(key);
        reasons.push(cleaned);
    };

    const qaIssues = Array.isArray(qualityAudit?.issues) ? qualityAudit.issues : [];
    qaIssues.forEach(pushReason);

    const detFindings = Array.isArray(qualityAudit?.deterministicFindings) ? qualityAudit.deterministicFindings : [];
    detFindings.forEach((f) => pushReason(typeof f === 'string' ? f : f?.issue));

    const criticalIssues = Array.isArray(finalIndustryAudit?.criticalIssues) ? finalIndustryAudit.criticalIssues : [];
    criticalIssues.forEach((c) => pushReason(typeof c === 'string' ? c : (c?.issue || c?.description)));

    const rawScore = qualityAudit?.score ?? finalIndustryAudit?.overallScore;
    const score = rawScore !== null && rawScore !== undefined && rawScore !== '' ? Number(rawScore) : null;
    if (score !== null && Number.isFinite(score) && score < 85 && reasons.length < 6) {
        pushReason(`Quality score ${Math.round(score)}/100 is below the 85 approval threshold.`);
    }

    if (reasons.length === 0) {
        pushReason('Quality review did not approve the draft for handoff.');
    }

    return {
        isNeedsWork: true,
        resultQuality: 'PARTIAL',
        qualityGateStatus: 'NEEDS_WORK',
        needsWorkReasons: reasons
    };
};
