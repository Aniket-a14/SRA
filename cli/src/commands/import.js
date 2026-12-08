import fs from 'node:fs/promises';
import path from 'node:path';
import { api, describeError } from '../api/api-client.js';
import { configManager } from '../config/config-manager.js';
import { logger } from '../utils/logger.js';

export async function importArtifact(filePath, options = {}) {
    logger.setJsonMode(options.json);
    if (!filePath) {
        logger.error('Provide a specification file path: sra import <file>');
        process.exitCode = 1;
        return;
    }

    const absPath = path.resolve(filePath);
    let rawBuffer;
    try {
        rawBuffer = await fs.readFile(absPath);
    } catch (error) {
        logger.error(`Could not read "${absPath}"`, error.message);
        process.exitCode = 1;
        return;
    }

    const filename = path.basename(absPath);
    const base64Data = rawBuffer.toString('base64');

    if (options.merge) {
        const config = await configManager.load();
        const analysisId = options.analysis || config.analysisId;
        if (!analysisId) {
            logger.error("No analysis linked for --merge. Pass -a <analysisId> or run 'sra init'.");
            process.exitCode = 1;
            return;
        }
        try {
            const response = await api.post(`/api/analyze/${encodeURIComponent(analysisId)}/import-merge`, {
                filename,
                base64Data,
                dryRun: Boolean(options.dryRun),
                inPlace: Boolean(options.inPlace)
            });
            const data = response?.data ?? response;
            if (options.json) {
                logger.json(data);
            } else {
                const d = data.diffSummary || {};
                const addedCount = Array.isArray(d.added) ? d.added.length : (d.addedCount ?? 0);
                const modifiedCount = Array.isArray(d.modified) ? d.modified.length : (d.modifiedCount ?? 0);
                const unapplied = Array.isArray(d.unapplied) ? d.unapplied : [];
                const prefix = options.dryRun ? '[Dry Run] ' : '';
                if (data.unchanged) {
                    logger.info(
                        `${prefix}Nothing changed merging "${filename}" into ${analysisId} (=${d.unchangedCount ?? 0} unchanged).`
                    );
                } else {
                    logger.success(
                        `${prefix}Merged "${filename}" into ${analysisId}: +${addedCount} added, ~${modifiedCount} modified, =${d.unchangedCount ?? 0} unchanged`
                    );
                }
                if (unapplied.length > 0) {
                    logger.warn(`${unapplied.length} unapplied change(s):`);
                    for (const entry of unapplied) {
                        const reqLabel = entry?.reqId || '(unknown)';
                        const fieldLabel = entry?.field ? ` (${entry.field})` : '';
                        logger.warn(`  - ${reqLabel}${fieldLabel}: ${entry?.reason || 'could not be applied'}`);
                    }
                }
            }
            return data;
        } catch (error) {
            logger.error('Merge import failed', describeError(error));
            process.exitCode = 1;
            return;
        }
    }

    try {
        const response = await api.post('/api/analyze/import', {
            filename,
            base64Data,
            projectId: options.project || null,
            organizationId: options.org || null,
            templateId: options.template || null,
            formatId: options.format || null,
            inferCustomTemplate: Boolean(options.infer),
            dryRun: Boolean(options.dryRun)
        });
        const data = response?.data ?? response;
        const importedCount = data.idPreservationReport?.preservedCount
            ?? data.idPreservationReport?.sourceCount
            ?? data.extractedRequirementsCount
            ?? 0;
        const id = data.analysis?.id;
        if (!options.dryRun && options.link && id && typeof configManager.save === 'function') {
            await configManager.save({ analysisId: id });
        }
        if (options.json) {
            logger.json(data);
        } else if (options.dryRun) {
            logger.success(`Previewed "${filename}": ${importedCount} requirements detected.`);
        } else {
            logger.success(`Imported "${filename}" as analysis ${id || '(created)'} (${importedCount} requirements).`);
        }
        return data;
    } catch (error) {
        logger.error('Import failed', describeError(error));
        process.exitCode = 1;
        return;
    }
}
