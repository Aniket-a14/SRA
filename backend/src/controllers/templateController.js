import {
    archiveTemplate,
    createSuiteBlueprint,
    createTemplate,
    getTemplateById,
    listSuiteBlueprints,
    listTemplates,
    updateTemplate
} from '../services/templateService.js';
import { compileUploadedTemplate } from '../services/templateCompilerService.js';
import { successResponse } from '../utils/response.js';

export const getTemplates = async (req, res, next) => {
    try {
        const templates = await listTemplates(req.user.userId, {
            organizationId: req.query?.organizationId || null,
            teamId: req.query?.teamId || null,
            scope: req.query?.scope || null,
            category: req.query?.category || null,
            includeSystem: req.query?.includeSystem !== 'false',
            includeArchived: req.query?.includeArchived === 'true'
        });
        return successResponse(res, { templates });
    } catch (error) {
        next(error);
    }
};

export const getTemplate = async (req, res, next) => {
    try {
        const template = await getTemplateById(req.user.userId, req.params.id);
        return successResponse(res, { template });
    } catch (error) {
        next(error);
    }
};

export const postTemplate = async (req, res, next) => {
    try {
        const template = await createTemplate(req.user.userId, req.body);
        return successResponse(res, { template }, 'Template created', 201);
    } catch (error) {
        next(error);
    }
};

export const putTemplate = async (req, res, next) => {
    try {
        const template = await updateTemplate(req.user.userId, req.params.id, req.body);
        return successResponse(res, { template }, 'Template updated');
    } catch (error) {
        next(error);
    }
};

export const deleteTemplate = async (req, res, next) => {
    try {
        const template = await archiveTemplate(req.user.userId, req.params.id);
        return successResponse(res, { template }, 'Template archived');
    } catch (error) {
        next(error);
    }
};

export const getBlueprints = async (req, res, next) => {
    try {
        const blueprints = await listSuiteBlueprints(req.user.userId, {
            organizationId: req.query?.organizationId || null
        });
        return successResponse(res, { blueprints });
    } catch (error) {
        next(error);
    }
};

export const postBlueprint = async (req, res, next) => {
    try {
        const blueprint = await createSuiteBlueprint(req.user.userId, req.body);
        return successResponse(res, { blueprint }, 'Suite blueprint created', 201);
    } catch (error) {
        next(error);
    }
};

export const postCompileTemplateUpload = async (req, res, next) => {
    try {
        const result = await compileUploadedTemplate({
            userId: req.user.userId,
            filename: req.body.filename,
            mimeType: req.body.mimeType || null,
            base64Data: req.body.base64Data || null,
            textData: req.body.textData || null,
            name: req.body.name || null,
            category: req.body.category || 'CUSTOM',
            scope: req.body.scope || 'ORGANIZATION',
            organizationId: req.body.organizationId || null,
            teamId: req.body.teamId || null,
            idPrefix: req.body.idPrefix || null,
            save: Boolean(req.body.save)
        });
        return successResponse(
            res,
            result,
            result.saved ? 'Company template compiled & saved' : 'Company template compiled into editable schema',
            result.saved ? 201 : 200
        );
    } catch (error) {
        next(error);
    }
};
