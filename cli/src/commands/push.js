import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { configManager } from '../config/config-manager.js';
import { readSpec, writeSpec, SPEC_FILE } from '../lib/spec.js';
import { buildTraceability } from '../lib/traceability.js';

const reqText = (r) => (typeof r === 'string' ? r : String(r?.description || '')).trim();
const reqId = (r) => (typeof r === 'string' ? null : r?.id || null);

/**
 * Reconcile local verification state against the remote document without mutating `resultJson`.
 *
 * Ownership is strictly split: the platform owns requirement *content* (`resultJson`), while
 * the CLI owns *verification state* (`metadata.cliTraceability`). Filtering out stale
 * requirement decisions ensures an `APPROVED_HUMAN` stamp is never silently carried onto
 * remotely edited wording, and deleted groups are warned rather than silently re-attached.
 */
function reconcileFeatureDecisions(remoteFeature, entry) {
    const remoteReqs = Array.isArray(remoteFeature?.functionalRequirements)
        ? remoteFeature.functionalRequirements
        : [];
    const byId = new Map();
    const byText = new Set();
    for (const item of remoteReqs) {
        const id = reqId(item);
        const text = reqText(item);
        if (id && !byId.has(id)) byId.set(id, text);
        if (text) byText.add(text);
    }

    const stale = [];
    const filteredReqs = (entry.functionalRequirements || []).filter((local) => {
        const id = reqId(local);
        const text = reqText(local);
        if (id && byId.has(id)) {
            if (byId.get(id) !== text) {
                stale.push(id);
                return false;
            }
            return true;
        }
        return byText.has(text);
    });

    return { filteredReqs, stale };
}

function reconcileSpecForTraceability(remoteJson, spec) {
    const skipped = [];
    const staleAll = [];
    const features = [];

    for (const feature of spec.features || []) {
        const sectionName = feature.source?.section;
        const kind = feature.source?.kind;
        if (!sectionName || kind !== 'feature-list') {
            features.push(feature);
            continue;
        }

        const remoteSection = Array.isArray(remoteJson[sectionName]) ? remoteJson[sectionName] : [];
        let index = feature.source?.index;
        if (typeof index !== 'number' || remoteSection[index]?.name !== feature.name) {
            index = remoteSection.findIndex((f) => f?.name === feature.name);
        }
        if (index < 0 || !remoteSection[index]) {
            skipped.push(feature.name);
            continue;
        }

        const { filteredReqs, stale } = reconcileFeatureDecisions(remoteSection[index], feature);
        staleAll.push(...stale);
        features.push({
            ...feature,
            source: { ...feature.source, index },
            functionalRequirements: filteredReqs
        });
    }

    return {
        traceSpec: { ...spec, features },
        skipped,
        stale: staleAll,
        featureSections: [...new Set(features.filter(f => f.source?.kind === 'feature-list' && f.source?.section).map(f => f.source.section))]
    };
}

/**
 * Send local verification results back to the platform.
 *
 * @param {{ json?: boolean, newVersion?: boolean }} [options] - `newVersion` records the
 *   results as a new analysis version instead of updating the current one in place.
 */
export async function push(options = {}) {
    logger.setJsonMode(options.json);
    logger.info('Pushing local verification results to the platform...');

    const config = await configManager.load();
    const analysisId = config.analysisId;

    if (!analysisId) {
        logger.error("No analysis linked. Run 'sra init' first.");
        process.exitCode = 1;
        return;
    }

    let spec;
    try {
        spec = await readSpec();
    } catch (error) {
        logger.error(
            error.code === 'ENOENT'
                ? `${SPEC_FILE} not found. Run "sra sync" first.`
                : `Could not read ${SPEC_FILE}`,
            error.code === 'ENOENT' ? null : error.message
        );
        process.exitCode = 1;
        return;
    }

    logger.startSpinner('Fetching the current remote document...');

    let remote;
    try {
        const response = await api.get(`/api/analyze/${analysisId}?mode=sync`);
        remote = response?.data || response;
    } catch (error) {
        logger.stopSpinner(false, 'Push failed');
        logger.error('Could not fetch the current document', describeError(error));
        process.exitCode = 1;
        return;
    }

    const remoteJson = remote?.resultJson || {};

    if (remote?.version && spec.version && remote.version !== spec.version) {
        logger.warn(`Remote is at v${remote.version} but the local spec was synced from v${spec.version}. Verification will be matched by name where positions have moved.`);
    }

    const {
        traceSpec,
        skipped: skippedAll,
        stale: staleAll,
        featureSections
    } = reconcileSpecForTraceability(remoteJson, spec);

    const expectedVersion = Number.isInteger(remote?.version)
        ? remote.version
        : (Number.isInteger(spec.version) ? spec.version : undefined);

    // Ownership split: verification state lives strictly in `metadata.cliTraceability`
    // while `resultJson` stays untouched and owned by the platform.
    const payload = {
        inPlace: !options.newVersion,
        // Alignment re-runs a full LLM check on the user's own key. A verification push
        // changes no requirement *content*, so paying for that check would be pure waste.
        skipAlignment: true,
        ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        metadata: { cliTraceability: buildTraceability(traceSpec) }
    };

    logger.updateSpinner(`Pushing ${(traceSpec.features || []).length} requirement group(s)...`);

    let updated;
    try {
        const response = await api.put(`/api/analyze/${analysisId}`, payload);
        updated = response?.data || response;
    } catch (error) {
        logger.stopSpinner(false, 'Push failed');
        logger.error('The platform rejected the update', describeError(error));
        process.exitCode = 1;
        return;
    }

    if (updated?.id && updated.id !== analysisId) {
        if (typeof configManager.save === 'function') {
            await configManager.save({ analysisId: updated.id });
        }
        spec.analysisId = updated.id;
        if (updated.version) spec.version = updated.version;
        await writeSpec(spec);
    }

    logger.stopSpinner(true, updated?.id && updated.id !== analysisId
        ? `Verification results pushed as v${updated.version || spec.version || 'new'} (${updated.id}).`
        : 'Verification results pushed.');

    if (featureSections.length > 0) {
        logger.info(`Recorded traceability for section(s): ${featureSections.join(', ')}`);
    } else {
        logger.info(`This ${spec.formatName || spec.formatId} document has no feature-shaped section — traceability was recorded against the document as a whole.`);
    }

    if (skippedAll.length > 0) {
        logger.warn(`Could not locate ${skippedAll.length} group(s) in the remote document (renamed or removed): ${skippedAll.join(', ')}`);
    }

    if (staleAll.length > 0) {
        logger.warn(
            `${staleAll.length} requirement(s) changed on the platform since you reviewed them, so their decisions were not applied: ${staleAll.join(', ')}`
        );
        logger.info(`Run "sra sync" then "sra review" to re-approve them against the current wording.`);
    }

    if (options.json) logger.json(payload.metadata.cliTraceability.summary);
}
