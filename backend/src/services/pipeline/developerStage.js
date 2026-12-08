import logger from '../../config/logger.js';
import { createTokenBroadcaster } from './tokenStream.js';
import { countFeatureEmptyRequirements } from '../../utils/requirementText.js';

export const FEATURE_CHUNK_SIZE = 2;

/**
 * Developer sectional generation. The SRS is written in ordered sections — shell → features
 * (in chunks) → requirements/glossary → appendices/diagrams — with provider-aware cooldowns
 * between calls (a no-op for paid/BYOK providers; see utils/throttle.js). Generating sectionally
 * keeps each call under the model's output-token ceiling and lets later sections reference the
 * earlier ones.
 *
 * Checkpoint each completed section before starting another provider call.
 *
 * @param {object} p
 * @param {string} p.text
 * @param {object} p.poOutput
 * @param {object} p.archOutput
 * @param {Array}  p.featureList
 * @param {object} p.devAgent
 * @param {string} p.projectName
 * @param {string} p.promptVersion
 * @param {string} p.ragContext
 * @param {(ms:number)=>Promise<void>} p.sleep
 * @param {(stage:string,msg:string,extra?:object)=>void} p.emitProgress
 * @param {number} p.cooldownMs
 * @returns {Promise<{ srsShell, allFeatures, srsRequirements, srsAppendices, srsDraft }>}
 */
export async function generateSrsSections({
    text, poOutput, archOutput, featureList, devAgent,
    projectName, promptVersion, profile = 'default', depth = 3, strictness = 3, ragContext, sleep, emitProgress, cooldownMs,
    concurrency = 1,
    resumeFrom = {}, onCheckpoint, beforeSection
}) {
    // Warms devAgent's per-run system-instruction cache for both variants before the
    // sequential sectional calls below — each miss triggers an async getDiagramAuthorityPrompt()
    // I/O call, so resolving both concurrently here saves ~1 round-trip versus letting the
    // first shell call and the first appendices call each pay for their own miss in series.
    // The sectional methods always re-derive their own instruction via getSystemInstruction
    // (a cache hit after this) rather than accepting one as a settings override — that override
    // was a way to bypass constructMasterPrompt's sanitizePromptSettings choke point.
    await Promise.all([
        devAgent.getSystemInstruction({ projectName, version: promptVersion, profile, depth, strictness }),
        devAgent.getSystemInstruction(
            { projectName, version: promptVersion, profile, depth, strictness },
            { profile: profile !== 'default' ? profile : 'developer', noSchema: true }
        )
    ]);
    // Relays the prose out of each section's JSON token stream to the live progress channel.
    const tokens = createTokenBroadcaster(emitProgress);
    const developerPromptSettings = {
        projectName,
        version: promptVersion,
        profile,
        depth,
        strictness,
        ragContext,
        onStream: tokens.onStream
    };

    try {
        let { srsShell, nextFeatureIndex = 0, allFeatures = [], completedFeatureChunks = {}, srsRequirements, srsAppendices } = resumeFrom;
        const save = stage => onCheckpoint?.({
            srsShell, nextFeatureIndex, allFeatures,
            ...(Object.keys(completedFeatureChunks).length > 0 && { completedFeatureChunks }),
            ...(srsRequirements && { srsRequirements }),
            ...(srsAppendices && { srsAppendices })
        }, stage);
        const start = async (stage, message, cooldown = false) => {
            beforeSection?.(stage);
            if (cooldown) await sleep(cooldownMs);
            emitProgress(stage, message);
            tokens.newDocument();
        };

        if (!srsShell) {
            await start('developer_shell', 'Drafting the SRS shell (introduction, scope, overview)...');
            srsShell = await devAgent.generateShell(text, poOutput, archOutput, developerPromptSettings);
            await save('developer_shell');
        }

        const safeConcurrency = Math.min(3, Math.max(1, Math.floor(Number(concurrency) || 1)));
        const featureChunks = [];
        for (let idx = nextFeatureIndex; idx < featureList.length; idx += FEATURE_CHUNK_SIZE) {
            const chunkIdx = Math.floor(idx / FEATURE_CHUNK_SIZE);
            featureChunks.push({ chunkIdx, startIdx: idx, items: featureList.slice(idx, idx + FEATURE_CHUNK_SIZE) });
        }

        if (featureChunks.length > 0 && safeConcurrency > 1) {
            const totalChunks = Math.ceil(featureList.length / FEATURE_CHUNK_SIZE);
            const batchResults = { ...completedFeatureChunks };
            const pendingChunks = featureChunks.filter((c) => !batchResults[c.chunkIdx]);
            let cursor = 0;

            emitProgress('developer_features', `Drafting system features in parallel (${nextFeatureIndex}/${featureList.length})...`);

            const runWorker = async () => {
                while (cursor < pendingChunks.length) {
                    const task = pendingChunks[cursor++];
                    beforeSection?.('developer_features');
                    logger.info({ msg: 'Developer feature chunk started (parallel)', chunkNumber: task.chunkIdx + 1, chunkCount: totalChunks });
                    const { systemFeatures } = await devAgent.generateFeatures(
                        text, srsShell, poOutput, archOutput, task.items, developerPromptSettings
                    );
                    batchResults[task.chunkIdx] = systemFeatures || [];
                    completedFeatureChunks = { ...batchResults };
                    const doneCount = nextFeatureIndex + Object.values(batchResults).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
                    await save('developer_features');
                    emitProgress('developer_features', `Writing system features (${Math.min(doneCount, featureList.length)}/${featureList.length})...`);
                }
            };

            const workerCount = Math.min(safeConcurrency, pendingChunks.length);
            await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

            const orderedParallelFeatures = featureChunks.flatMap((c) => batchResults[c.chunkIdx] || []);
            allFeatures = [...allFeatures, ...orderedParallelFeatures];
            nextFeatureIndex = featureList.length;
            completedFeatureChunks = {};
            await save('developer_features');
        } else {
            while (nextFeatureIndex < featureList.length) {
                const chunk = featureList.slice(nextFeatureIndex, nextFeatureIndex + FEATURE_CHUNK_SIZE);
                const chunkNumber = Math.floor(nextFeatureIndex / FEATURE_CHUNK_SIZE) + 1;
                const chunkCount = Math.ceil(featureList.length / FEATURE_CHUNK_SIZE);
                await start('developer_features', `Writing system features (${nextFeatureIndex}/${featureList.length})...`, true);
                logger.info({ msg: 'Developer feature chunk started', chunkNumber, chunkCount });
                const { systemFeatures } = await devAgent.generateFeatures(
                    text, srsShell, poOutput, archOutput, chunk, developerPromptSettings
                );
                allFeatures = [...allFeatures, ...(systemFeatures || [])];
                nextFeatureIndex += chunk.length;
                await save('developer_features');
                emitProgress('developer_features', `Writing system features (${nextFeatureIndex}/${featureList.length})...`);
            }
        }

        // Deterministic guard: regenerate individual features whose functionalRequirements
        // carry ID-only stubs (e.g. "P-REQ-001") or empty arrays, leaving valid features untouched.
        const failingIndices = [];
        allFeatures.forEach((feat, idx) => {
            if (countFeatureEmptyRequirements(feat) > 0) failingIndices.push(idx);
        });
        if (failingIndices.length > 0 && typeof devAgent.generateFeatures === 'function') {
            for (const idx of failingIndices.slice(0, 6)) {
                const broken = allFeatures[idx];
                const beforeMissing = countFeatureEmptyRequirements(broken);
                const featureName = broken?.name || `Feature #${idx + 1}`;
                const outline = featureList.find((f) => f?.name === featureName) || featureList[idx] || { name: featureName };
                const repairInstruction = `Feature "${featureName}" had ${beforeMissing} requirement entry(s) missing specification prose (bare ID or empty). Regenerate "${featureName}" with complete, testable requirement sentences for every requirement; never emit ID-only entries like "P-REQ-001".`;
                await start('developer_features', `Regenerating empty requirements for "${featureName}"...`, true);
                try {
                    const { systemFeatures } = await devAgent.generateFeatures(
                        text, srsShell, poOutput, archOutput, [outline], { ...developerPromptSettings, repairInstruction }
                    );
                    const candidate = Array.isArray(systemFeatures) && systemFeatures[0] ? systemFeatures[0] : null;
                    if (candidate && typeof candidate === 'object' && Array.isArray(candidate.functionalRequirements) && countFeatureEmptyRequirements(candidate) < beforeMissing) {
                        allFeatures[idx] = candidate;
                        await save('developer_features');
                        emitProgress('developer_features', `Repaired requirements for "${featureName}".`);
                    }
                } catch (err) {
                    if (err?.invocationDeadline || err?.paused) throw err;
                    logger.warn({ msg: 'Per-feature requirement regeneration failed, keeping current draft', featureName, error: err?.message });
                }
            }
        }

        const sections1And2 = { ...srsShell, systemFeatures: allFeatures };
        if (!srsRequirements) {
            await start('developer_requirements', 'Writing functional/non-functional requirements and glossary...', true);
            srsRequirements = await devAgent.generateRequirements(text, sections1And2, poOutput, archOutput, developerPromptSettings);
            await save('developer_requirements');
        }

        if (!srsAppendices) {
            await start('developer_appendices', 'Generating appendices and diagrams...', true);
            const sections123 = { ...sections1And2, ...srsRequirements };
            srsAppendices = await devAgent.generateAppendices(text, sections123, poOutput, archOutput, developerPromptSettings);
            await save('developer_appendices');
        }

        tokens.finish();

        // STITCHING: Assemble the final draft
        const srsDraft = {
            ...srsShell,
            systemFeatures: allFeatures,
            ...srsRequirements,
            ...srsAppendices
        };

        return { srsShell, allFeatures, srsRequirements, srsAppendices, srsDraft };
    } finally {
        // A pending flush timer would hold the worker's event loop open past the stage.
        tokens.clear();
    }
}
