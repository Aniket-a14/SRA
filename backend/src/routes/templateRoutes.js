import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { aiLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    compileTemplateUploadSchema,
    createBlueprintSchema,
    createTemplateSchema,
    updateTemplateSchema
} from '../utils/validationSchemas.js';
import {
    deleteTemplate,
    getBlueprints,
    getTemplate,
    getTemplates,
    postBlueprint,
    postCompileTemplateUpload,
    postTemplate,
    putTemplate
} from '../controllers/templateController.js';

const router = express.Router();

router.use(authenticate);

router.get('/', requireScope('read'), getTemplates);
router.post('/', requireScope('write'), validate(createTemplateSchema), postTemplate);
// Parses an uploaded document, so it carries the same limiter as POST /analyze/ingest.
router.post('/compile-upload', aiLimiter, requireScope('write'), validate(compileTemplateUploadSchema), postCompileTemplateUpload);
router.get('/blueprints', requireScope('read'), getBlueprints);
router.post('/blueprints', requireScope('write'), validate(createBlueprintSchema), postBlueprint);
router.get('/:id', requireScope('read'), getTemplate);
router.put('/:id', requireScope('write'), validate(updateTemplateSchema), putTemplate);
router.delete('/:id', requireScope('admin'), deleteTemplate);

export default router;
