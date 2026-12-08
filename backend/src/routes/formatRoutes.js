import express from 'express';
import {
    listFormats,
    getFormat,
    isValidFormatId,
    DEFAULT_FORMAT_ID,
    SUITE_FORMAT_LIST
} from '../formats/index.js';
import { successResponse } from '../utils/response.js';

const router = express.Router();

// Deliberately unauthenticated. The format registry is static, non-sensitive metadata that
// already ships inside the public frontend bundle; requiring a key here would only stop
// `sra formats` from working before `sra init`, which is exactly when it is most useful.

/** GET /api/formats — every SRS standard the pipeline can generate (pass ?includeSuite=true for URS/FRS/DS/IQ/OQ/PQ/RTM). */
router.get('/', (req, res) => {
    const includeSuite = req.query?.includeSuite === 'true';
    const core = listFormats();
    return successResponse(res, {
        defaultFormatId: DEFAULT_FORMAT_ID,
        formats: includeSuite ? [...core, ...SUITE_FORMAT_LIST] : core
    });
});

/**
 * GET /api/formats/:id — the full descriptor (sections, kinds, requirement model, custom attributes & table columns).
 */
router.get('/:id', (req, res, next) => {
    const { id } = req.params;

    if (!isValidFormatId(id)) {
        const error = new Error(`Unknown format '${id}'`);
        error.statusCode = 404;
        return next(error);
    }

    const spec = getFormat(id);
    return successResponse(res, {
        id: spec.id,
        name: spec.name,
        description: spec.description,
        category: spec.category || 'SRS',
        idPrefix: spec.idPrefix || null,
        tier: spec.tier,
        requirementModel: spec.requirementModel,
        customAttributes: Array.isArray(spec.customAttributes) ? spec.customAttributes : undefined,
        sections: spec.sections.map(({
            id: sectionId,
            number,
            title,
            kind,
            requirementModel,
            appendix,
            fields,
            columns,
            sourceSection,
            targetSection
        }) => ({
            id: sectionId,
            number,
            title,
            kind,
            requirementModel,
            appendix: Boolean(appendix),
            fields: Array.isArray(fields) ? fields.map(({ id: fieldId, label, kind: fieldKind }) => ({ id: fieldId, label, kind: fieldKind })) : undefined,
            columns: Array.isArray(columns) ? columns : undefined,
            ...(sourceSection ? { sourceSection } : {}),
            ...(targetSection ? { targetSection } : {})
        }))
    });
});

export default router;
