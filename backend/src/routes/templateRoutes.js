import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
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

router.get('/', getTemplates);
router.post('/', validate(createTemplateSchema), postTemplate);
router.post('/compile-upload', validate(compileTemplateUploadSchema), postCompileTemplateUpload);
router.get('/blueprints', getBlueprints);
router.post('/blueprints', validate(createBlueprintSchema), postBlueprint);
router.get('/:id', getTemplate);
router.put('/:id', validate(updateTemplateSchema), putTemplate);
router.delete('/:id', deleteTemplate);

export default router;
