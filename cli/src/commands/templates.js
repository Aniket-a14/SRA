import fs from 'node:fs/promises';
import path from 'node:path';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';

export async function templatesCommand(options = {}) {
    logger.setJsonMode(options.json);

    if (options.compile) {
        const absPath = path.resolve(options.compile);
        let raw;
        try {
            raw = await fs.readFile(absPath);
        } catch (error) {
            logger.error(`Could not read template file "${absPath}"`, error.message);
            process.exitCode = 1;
            return;
        }
        try {
            const response = await api.post('/api/templates/compile-upload', {
                filename: path.basename(absPath),
                base64Data: raw.toString('base64'),
                name: options.name || undefined,
                category: options.category || 'CUSTOM',
                scope: options.org ? 'ORGANIZATION' : 'PERSONAL',
                organizationId: options.org || null,
                idPrefix: options.prefix || undefined,
                save: Boolean(options.save)
            });
            const data = response?.data ?? response;
            if (options.json) {
                logger.json(data);
            } else {
                const tpl = data.template || data.templateCandidate;
                const count = tpl?.formatSpecJson?.sections?.length || 0;
                logger.success(
                    `${data.saved ? 'Saved' : 'Compiled preview'} template "${tpl?.name}" (${tpl?.category}, ${count} sections)`
                );
            }
            return data;
        } catch (error) {
            logger.error('Template compilation failed', describeError(error));
            process.exitCode = 1;
            return;
        }
    }

    try {
        const qs = new URLSearchParams();
        if (options.org) qs.set('organizationId', options.org);
        if (options.category) qs.set('category', options.category);
        qs.set('includeSystem', 'true');
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const response = await api.get(`/api/templates${suffix}`);
        const data = response?.data ?? response;
        const list = data.templates || [];
        if (options.json) {
            logger.json({ templates: list });
        } else {
            for (const tpl of list) {
                logger.info(`[${tpl.scope}] ${tpl.name} (${tpl.category}) — slug=${tpl.slug} v${tpl.version}`);
            }
        }
        return list;
    } catch (error) {
        logger.error('Failed to list templates', describeError(error));
        process.exitCode = 1;
        return;
    }
}
