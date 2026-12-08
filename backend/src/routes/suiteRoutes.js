import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    createSuiteSchema,
    generateSuiteNodeSchema,
    resolveSuiteTraceSchema
} from '../utils/validationSchemas.js';
import {
    getSuiteDetail,
    getSuites,
    getSuiteTraces,
    postGenerateSuiteNode,
    postResolveSuiteTrace,
    postSuite
} from '../controllers/suiteController.js';

const router = express.Router();

router.use(authenticate);

router.get('/', requireScope('read'), getSuites);
router.post('/', requireScope('write'), validate(createSuiteSchema), postSuite);
router.get('/:id', requireScope('read'), getSuiteDetail);
router.post('/:id/nodes/:slotKey/generate', requireScope('write'), validate(generateSuiteNodeSchema), postGenerateSuiteNode);
router.get('/:id/traces', requireScope('read'), getSuiteTraces);
router.post('/:id/traces/:traceId/resolve', requireScope('write'), validate(resolveSuiteTraceSchema), postResolveSuiteTrace);

export default router;
