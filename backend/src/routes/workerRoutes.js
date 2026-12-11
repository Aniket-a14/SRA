import express from 'express';
import { processJob, reconcileJobs, billingRemindersJob, handleDeadLetterJob, extractGraphJob, backfillKnowledgeJob } from '../controllers/workerController.js';
import { Receiver } from "@upstash/qstash";
import { log } from '../middleware/logger.js';

const router = express.Router();

const receiver = new Receiver({
    currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY,
    nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY,
});

// Middleware to verify QStash signature
// Runs in app.js before the body parser. Outside development every genuine delivery carries
// an Upstash-Signature header, so a request without one is refused before its body is read.
// (In development verifyQStash also accepts the x-worker-secret header instead.)
export const rejectUnsignedWorker = (req, res, next) => {
    if (process.env.NODE_ENV === 'development' || req.headers['upstash-signature']) return next();
    return res.status(401).send("Invalid Signature");
};

const verifyQStash = async (req, res, next) => {
    // In dev without QStash signatures, verify using a shared secret
    if (process.env.NODE_ENV === 'development' && !req.headers['upstash-signature']) {
        const devToken = req.headers['x-worker-secret'];
        const devSecret = process.env.QSTASH_TOKEN;
        // `devToken === devSecret` alone was true when both were undefined — with
        // QSTASH_TOKEN unset, sending no header at all authenticated as the worker. Requiring
        // the secret to exist is what makes the comparison mean anything.
        if ((devSecret && devToken === devSecret) || process.env.MOCK_QSTASH === 'true') {
            req.qstashVerified = true;
            return next();
        }
        log.error("Worker endpoint called in dev without valid x-worker-secret header");
        return res.status(401).send("Unauthorized: Missing worker secret");
    }

    const signature = req.headers["upstash-signature"];
    // A bodyless scheduled POST bypasses Express's JSON parser. Only use the empty
    // string when the transport confirms no bytes were sent.
    if (!req.rawBody && (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0)) {
        return res.status(401).send("Invalid Signature");
    }
    const body = req.rawBody?.toString('utf8') ?? '';

    // Derive from the actual request path (not hardcoded to /process) so this
    // middleware verifies correctly on every route it's mounted on, e.g. /reconcile —
    // QStash signs each scheduled call against its real destination URL.
    const baseUrl = (process.env.BACKEND_URL || "http://localhost:3000").replace(/\/$/, "");
    const url = `${baseUrl}${req.originalUrl}`;

    try {
        const isValid = await receiver.verify({
            signature,
            body,
            url
        });

        if (!isValid) {
            log.error("QStash signature verification failed");
            return res.status(401).send("Invalid Signature");
        }
        req.qstashVerified = true;
        next();
    } catch (err) {
        log.error({ msg: "QStash Verification Failed", error: err.message });
        res.status(401).send("Invalid Signature");
    }
};

// workerUnverifiedLimiter and rejectUnsignedWorker run in app.js before the body parser. The
// limiter counts only requests that end without a verified signature, so a burst of genuine
// QStash deliveries (which all come from the same few addresses) is never refused.
const verified = [verifyQStash];

router.post('/process', verified, processJob);
router.post('/extract-graph', verified, extractGraphJob);
router.post('/backfill-knowledge', verified, backfillKnowledgeJob);
router.post('/reconcile', verified, reconcileJobs);
router.post('/billing-reminders', verified, billingRemindersJob);
router.post('/dlq', verified, handleDeadLetterJob);

export default router;
