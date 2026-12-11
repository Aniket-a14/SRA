import express from 'express';
import { analyze, getHistory, getAnalysis, getAnalysisContracts, getBaseline, submitBaseline, reviewAnalysisBaseline, getChangeImpact, upsertTraceabilityLinks, ingestAnalysisBrief, postImportSrs, postOpenSample, postImportMergeSrs, postEvolveSrs, chat, chatStream, getChatHistory, updateAnalysis, checkJobStatus, getHistoryForRoot, performComparison, regenerate, finalizeAnalysis, validateAnalysis, expandFeature, repairDiagram, autoFixValidationIssue, deleteAnalysis, resumeAnalysis, exportPdf, extractAnalysisGraph } from '../controllers/analysisController.js';
import { streamAnalysisProgress } from '../controllers/streamController.js';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { aiLimiter, pdfLimiter } from '../middleware/rateLimiters.js';

import { validate } from '../middleware/validationMiddleware.js';
import {
    analyzeSchema,
    idParamSchema,
    getAnalysisSchema,
    rootIdParamSchema,
    diffParamSchema,
    updateAnalysisSchema,
    chatSchema,
    regenerateSchema,
    autoFixSchema,
    expandFeatureSchema,
    repairDiagramSchema,
    deleteAnalysisSchema, resumeAnalysisSchema, exportPdfSchema, finalizeAnalysisSchema, getAnalysisContractsSchema, baselineSubmitSchema, baselineReviewSchema, changeImpactSchema, traceabilityLinksSchema, ingestBriefSchema, importSrsSchema, importMergeSrsSchema, evolveSrsSchema } from '../utils/validationSchemas.js';

const router = express.Router();

router.use(authenticate);

// Analysis Routes — apply strict aiLimiter only to AI execution/mutation routes so reads skip extra Redis RTTs.
router.post('/', aiLimiter, requireScope('write'), validate(analyzeSchema), analyze);
router.post('/ingest', aiLimiter, requireScope('write'), validate(ingestBriefSchema), ingestAnalysisBrief);
router.post('/import', aiLimiter, requireScope('write'), validate(importSrsSchema), postImportSrs);
// The finished sample document for someone with no AI key yet. Calls no model. The global
// apiLimiter (app.js) already covers it; the service makes repeat calls cheap and idempotent.
router.post('/sample', requireScope('write'), postOpenSample);
router.post('/:id/import-merge', aiLimiter, requireScope('write'), validate(importMergeSrsSchema), postImportMergeSrs);
router.post('/:id/evolve', aiLimiter, requireScope('write'), validate(evolveSrsSchema), postEvolveSrs);
router.get('/job/:id', requireScope('read'), validate(idParamSchema), checkJobStatus);
router.get('/', requireScope('read'), getHistory);
router.get('/history/:rootId', requireScope('read'), validate(rootIdParamSchema), getHistoryForRoot);
router.get('/diff/:id1/:id2', requireScope('read'), validate(diffParamSchema), performComparison);
router.get('/:id/stream', requireScope('read'), validate(idParamSchema), streamAnalysisProgress);
router.get('/:id/contracts', requireScope('read'), validate(getAnalysisContractsSchema), getAnalysisContracts);
router.get('/:id/baseline', requireScope('read'), validate(idParamSchema), getBaseline);
router.post('/:id/baseline/submit', requireScope('write'), validate(baselineSubmitSchema), submitBaseline);
router.post('/:id/baseline/review', requireScope('write'), validate(baselineReviewSchema), reviewAnalysisBaseline);
router.post('/:id/impact', requireScope('read'), validate(changeImpactSchema), getChangeImpact);
router.post('/:id/traceability/links', requireScope('write'), validate(traceabilityLinksSchema), upsertTraceabilityLinks);
router.get('/:id', requireScope('read'), validate(getAnalysisSchema), getAnalysis);
router.put('/:id', requireScope('write'), validate(updateAnalysisSchema), updateAnalysis);
router.delete('/:id', requireScope('admin'), validate(deleteAnalysisSchema), deleteAnalysis);
router.post('/:id/regenerate', aiLimiter, requireScope('write'), validate(regenerateSchema), regenerate);
router.post('/:id/resume', aiLimiter, requireScope('write'), validate(resumeAnalysisSchema), resumeAnalysis);
router.post('/:id/validate', aiLimiter, requireScope('write'), validate(idParamSchema), validateAnalysis);
router.post('/:id/finalize', requireScope('write'), validate(finalizeAnalysisSchema), finalizeAnalysis);
router.post('/:id/graph/extract', aiLimiter, requireScope('write'), validate(idParamSchema), extractAnalysisGraph);
router.post('/:id/auto-fix', aiLimiter, requireScope('write'), validate(autoFixSchema), autoFixValidationIssue);
router.post('/:id/chat', aiLimiter, requireScope('write'), validate(chatSchema), chat);
router.post('/:id/chat/stream', aiLimiter, requireScope('write'), validate(chatSchema), chatStream);
router.get('/:id/chat', requireScope('read'), validate(idParamSchema), getChatHistory);
router.post('/expand-feature', aiLimiter, requireScope('write'), validate(expandFeatureSchema), expandFeature);
router.post('/repair-diagram', aiLimiter, requireScope('write'), validate(repairDiagramSchema), repairDiagram);
// Compiles caller-supplied LaTeX (up to 2MB) on the PDF renderer, so it takes the same 'write'
// scope as the other routes that make the server do work on the caller's input. Browser sessions
// hold every scope; only a read-only API key is refused.
router.post('/export-pdf', pdfLimiter, requireScope('write'), validate(exportPdfSchema), exportPdf);


export default router;
