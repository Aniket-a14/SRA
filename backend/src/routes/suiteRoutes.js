import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    attachSuiteNodeSchema,
    createSuiteFromAnalysisSchema,
    createSuiteSchema,
    createSuiteTraceSchema,
    deleteSuiteTraceSchema,
    generateAllNodesSchema,
    generateSuiteChainSchema,
    generateSuiteNodeSchema,
    resolveSuiteTraceSchema,
    syncSuspectNodeSchema
} from '../utils/validationSchemas.js';
import {
    deleteSuiteTrace,
    getSuiteDetail,
    getSuites,
    getSuiteTraces,
    postAttachSuiteNode,
    postCreateSuiteFromAnalysis,
    postCreateSuiteTrace,
    postGenerateAllNodes,
    postGenerateSuiteChain,
    postGenerateSuiteNode,
    postResolveSuiteTrace,
    postSuite,
    postSyncSuspectNode
} from '../controllers/suiteController.js';

const router = express.Router();

router.use(authenticate);

router.get('/', requireScope('read'), getSuites);
router.post('/', requireScope('write'), validate(createSuiteSchema), postSuite);
router.post('/generate-chain', requireScope('write'), validate(generateSuiteChainSchema), postGenerateSuiteChain);
router.post('/from-analysis/:analysisId', requireScope('write'), validate(createSuiteFromAnalysisSchema), postCreateSuiteFromAnalysis);
router.get('/:id', requireScope('read'), getSuiteDetail);
router.post('/:id/generate-all', requireScope('write'), validate(generateAllNodesSchema), postGenerateAllNodes);
router.post('/:id/nodes/:slotKey/generate', requireScope('write'), validate(generateSuiteNodeSchema), postGenerateSuiteNode);
router.post('/:id/nodes/:slotKey/attach', requireScope('write'), validate(attachSuiteNodeSchema), postAttachSuiteNode);
router.post('/:id/nodes/:slotKey/sync-suspects', requireScope('write'), validate(syncSuspectNodeSchema), postSyncSuspectNode);
router.get('/:id/traces', requireScope('read'), getSuiteTraces);
router.post('/:id/traces', requireScope('write'), validate(createSuiteTraceSchema), postCreateSuiteTrace);
router.post('/:id/traces/:traceId/resolve', requireScope('write'), validate(resolveSuiteTraceSchema), postResolveSuiteTrace);
router.delete('/:id/traces/:traceId', requireScope('write'), validate(deleteSuiteTraceSchema), deleteSuiteTrace);

export default router;
