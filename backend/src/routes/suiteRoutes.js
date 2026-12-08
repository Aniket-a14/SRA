import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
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

router.get('/', getSuites);
router.post('/', validate(createSuiteSchema), postSuite);
router.get('/:id', getSuiteDetail);
router.post('/:id/nodes/:slotKey/generate', validate(generateSuiteNodeSchema), postGenerateSuiteNode);
router.get('/:id/traces', getSuiteTraces);
router.post('/:id/traces/:traceId/resolve', validate(resolveSuiteTraceSchema), postResolveSuiteTrace);

export default router;
