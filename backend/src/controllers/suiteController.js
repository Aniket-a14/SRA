import {
    createSuite,
    generateSuiteNode,
    getSuite,
    listSuites,
    listSuiteTraces,
    resolveSuiteTrace
} from '../services/suiteService.js';
import { successResponse } from '../utils/response.js';

export const getSuites = async (req, res, next) => {
    try {
        const suites = await listSuites(req.user.userId, {
            organizationId: req.query?.organizationId || null,
            projectId: req.query?.projectId || null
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

export const getSuiteDetail = async (req, res, next) => {
    try {
        const suite = await getSuite(req.user.userId, req.params.id);
        return successResponse(res, { suite });
    } catch (error) {
        next(error);
    }
};

export const postGenerateSuiteNode = async (req, res, next) => {
    try {
        const result = await generateSuiteNode(req.user.userId, req.params.id, req.params.slotKey, req.body || {});
        return successResponse(res, result, `Suite node '${req.params.slotKey}' generated`, 201);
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

export const postResolveSuiteTrace = async (req, res, next) => {
    try {
        const trace = await resolveSuiteTrace(req.user.userId, req.params.id, req.params.traceId, req.body || {});
        return successResponse(res, { trace }, 'Suite traceability link updated');
    } catch (error) {
        next(error);
    }
};
