import logger from '../../config/logger.js';
import { createTokenBroadcaster } from './tokenStream.js';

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
        let { srsShell, nextFeatureIndex = 0, allFeatures = [], srsRequirements, srsAppendices } = resumeFrom;
        const save = stage => onCheckpoint?.({
            srsShell, nextFeatureIndex, allFeatures,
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
