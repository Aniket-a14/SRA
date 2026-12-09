import {
    attachAnalysisToSuiteSlot,
    createManualSuiteTrace,
    createSuite,
    createSuiteFromAnalysis,
    deleteManualSuiteTrace,
    generateAllRemainingNodes,
    generateSuiteChain,
    generateSuiteNode,
    getSuite,
    listSuites,
    listSuiteTraces,
    resolveSuiteTrace,
    syncSuspectSuiteNode
} from '../services/suiteService.js';
import { successResponse } from '../utils/response.js';

export const getSuites = async (req, res, next) => {
    try {
        const suites = await listSuites(req.user.userId, {
            organizationId: req.query?.organizationId || null,
            projectId: req.query?.projectId || null,
            scope: req.query?.scope || 'all'
        });
        return successResponse(res, { suites });
    } catch (error) {
        next(error);
    }
};

export const postSuite = async (req, res, next) => {
    try {
        const suite = await createSuite(req.user.userId, req.body);
        return successResponse(res, { suite }, 'Document suite created', 201);
    } catch (error) {
        next(error);
    }
};

export const postGenerateSuiteChain = async (req, res, next) => {
    try {
        const result = await generateSuiteChain(req.user.userId, req.body);
        const status = result.mode === 'ai' ? 202 : 201;
        return successResponse(res, result, 'Interconnected suite generation started', status);
    } catch (error) {
        next(error);
    }
};

export const postCreateSuiteFromAnalysis = async (req, res, next) => {
    try {
        const result = await createSuiteFromAnalysis(req.user.userId, req.params.analysisId, req.body || {});
        const status = result.queuedJobs?.length > 0 ? 202 : 201;
        return successResponse(res, result, 'Connected suite created from specification', status);
    } catch (error) {
        next(error);
    }
};

export const getSuiteDetail = async (req, res, next) => {
    try {
        const suite = await getSuite(req.user.userId, req.params.id);
        return successResponse(res, { suite });
    } catch (error) {
        next(error);
    }
};

export const postGenerateAllNodes = async (req, res, next) => {
    try {
        const result = await generateAllRemainingNodes(req.user.userId, req.params.id, req.body || {});
        const status = result.mode === 'ai' ? 202 : 201;
        return successResponse(res, result, 'Suite document generation started', status);
    } catch (error) {
        next(error);
    }
};

export const postGenerateSuiteNode = async (req, res, next) => {
    try {
        const result = await generateSuiteNode(req.user.userId, req.params.id, req.params.slotKey, req.body || {});
        const status = result.queued ? 202 : 201;
        return successResponse(res, result, `Suite node '${req.params.slotKey}' ${result.queued ? 'queued' : 'generated'}`, status);
    } catch (error) {
        next(error);
    }
};

export const postAttachSuiteNode = async (req, res, next) => {
    try {
        const suite = await attachAnalysisToSuiteSlot(req.user.userId, req.params.id, req.params.slotKey, req.body);
        return successResponse(res, { suite }, `Specification linked to suite slot '${req.params.slotKey}'`);
    } catch (error) {
        next(error);
    }
};

export const postSyncSuspectNode = async (req, res, next) => {
    try {
        const result = await syncSuspectSuiteNode(req.user.userId, req.params.id, req.params.slotKey, req.body || {});
        const status = result.queued ? 202 : 201;
        return successResponse(res, result, `Suite node '${req.params.slotKey}' suspect sync started`, status);
    } catch (error) {
        next(error);
    }
};

export const getSuiteTraces = async (req, res, next) => {
    try {
        const traces = await listSuiteTraces(req.user.userId, req.params.id);
        return successResponse(res, { traces });
    } catch (error) {
        next(error);
    }
};

export const postCreateSuiteTrace = async (req, res, next) => {
    try {
        const trace = await createManualSuiteTrace(req.user.userId, req.params.id, req.body);
        return successResponse(res, { trace }, 'Cross-document traceability link created', 201);
    } catch (error) {
        next(error);
    }
};

export const deleteSuiteTrace = async (req, res, next) => {
    try {
        const result = await deleteManualSuiteTrace(req.user.userId, req.params.id, req.params.traceId);
        return successResponse(res, result, 'Traceability link deleted');
    } catch (error) {
        next(error);
    }
};

export const postResolveSuiteTrace = async (req, res, next) => {
    try {
        const trace = await resolveSuiteTrace(req.user.userId, req.params.id, req.params.traceId, req.body || {});
        return successResponse(res, { trace }, 'Suite traceability link updated');
    } catch (error) {
        next(error);
    }
};
