import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import prisma from '../config/prisma.js';
import { successResponse } from '../utils/response.js';
import { assertAnalysisAccess } from '../utils/ownership.js';
import {
    verifyGitHubWebhookSignature,
    processGitHubWebhookEvent,
    exportPortableWorkItems
} from '../services/githubSyncService.js';
import {
    isDodoWebhookConfigured,
    verifyDodoWebhookSignature,
    processDodoWebhookEvent
} from '../services/billing/dodoWebhookService.js';

const router = express.Router();

// Inbound GitHub App / Repository Webhook (HMAC-SHA256 verified, idempotent by X-GitHub-Delivery)
router.post('/github/webhook', async (req, res, next) => {
    try {
        const secret = process.env.GITHUB_WEBHOOK_SECRET;
        if (!secret) {
            return res.status(503).json({ success: false, message: 'GITHUB_WEBHOOK_SECRET not configured' });
        }
        const signature = req.headers['x-hub-signature-256'];
        const rawBody = req.rawBody || JSON.stringify(req.body || {});
        if (!verifyGitHubWebhookSignature({ rawBody, signatureHeader: signature, secret })) {
            return res.status(401).json({ success: false, message: 'Invalid GitHub webhook signature' });
        }

        const eventName = String(req.headers['x-github-event'] || 'unknown');
        const deliveryId = req.headers['x-github-delivery'] ? String(req.headers['x-github-delivery']) : null;
        const result = await processGitHubWebhookEvent({
            eventName,
            deliveryId,
            payload: req.body
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
});

// Inbound Dodo Payments Webhook (Standard Webhooks / HMAC-SHA256 verified, idempotent by eventId)
router.post('/dodo/webhook', async (req, res, next) => {
    try {
        if (!isDodoWebhookConfigured()) {
            return res.status(503).json({
                success: false,
                message: 'DODO_PAYMENTS_WEBHOOK_SECRET not configured (Dodo application pending approval)'
            });
        }
        const rawBody = req.rawBody || JSON.stringify(req.body || {});
        if (!verifyDodoWebhookSignature({ rawBody, headers: req.headers })) {
            return res.status(401).json({ success: false, message: 'Invalid Dodo webhook signature' });
        }
        const eventId = String(
            req.headers['webhook-id'] || req.body?.event_id || req.body?.id || ''
        ).trim();
        const eventType = String(req.body?.type || req.body?.event_type || 'unknown').trim();
        const result = await processDodoWebhookEvent({
            eventId,
            eventType,
            payload: req.body
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
});

router.use(authenticate);

// Portable work-item export (CSV for Jira/Linear Free, Markdown/JSON for GitHub/Gitea/Plane)
router.get('/analyses/:id/work-items/export', requireScope('read'), async (req, res, next) => {
    try {
        const format = String(req.query?.format || 'markdown');
        const result = await exportPortableWorkItems({
            analysisId: req.params.id,
            userId: req.user.userId,
            format
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
});

// Idempotently upsert ExternalWorkItemLink records synced by `sra issues sync`
router.post('/analyses/:id/work-items/links', requireScope('write'), async (req, res, next) => {
    try {
        const analysisId = req.params.id;
        const { analysis } = await assertAnalysisAccess(analysisId, req.user.userId, 'EDITOR');
        const links = Array.isArray(req.body?.links) ? req.body.links : [];
        let upserted = 0;

        for (const item of links) {
            if (!item?.reqId || !item?.externalId) continue;
            const provider = String(item.provider || 'GITHUB').toUpperCase();
            await prisma.externalWorkItemLink.upsert({
                where: { analysisId_reqId_provider: { analysisId, reqId: item.reqId, provider } },
                create: {
                    analysisId,
                    projectId: analysis.projectId || null,
                    reqId: item.reqId,
                    provider,
                    externalId: String(item.externalId),
                    externalUrl: item.externalUrl ? String(item.externalUrl) : null,
                    lastSyncedHash: item.lastSyncedHash ? String(item.lastSyncedHash) : null,
                    state: String(item.state || 'OPEN').toUpperCase()
                },
                update: {
                    externalId: String(item.externalId),
                    externalUrl: item.externalUrl ? String(item.externalUrl) : null,
                    lastSyncedHash: item.lastSyncedHash ? String(item.lastSyncedHash) : null,
                    state: String(item.state || 'OPEN').toUpperCase()
                }
            });
            upserted += 1;
        }

        return successResponse(res, { analysisId, upserted });
    } catch (error) {
        next(error);
    }
});

export default router;
