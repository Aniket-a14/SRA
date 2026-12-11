import express from 'express';
import {
    getIndexing,
    getModelQuota,
    getPlan,
    getProviderKeys,
    previewTeamSeats,
    previewUpgradeToTeam,
    putIndexing,
    getSharedKnowledgeSettings,
    putSharedKnowledgeSettings,
    putProviderKey,
    refreshProviderKeyModels,
    removeProviderKey,
    startBillingPortal,
    startTeamCheckout,
    updateTeamSeats,
    upgradeToTeam,
    verifyProviderKey
} from '../controllers/settingsController.js';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validationMiddleware.js';
import { indexingChoiceSchema, sharedKnowledgeSchema, providerKeyBodySchema, providerParamSchema, verifyProviderKeySchema } from '../utils/validationSchemas.js';

const router = express.Router();

router.use(authenticate);

// Provider keys are the user's third-party billing credentials. Reading the masked list is
// ordinary; writing, replacing or deleting one requires 'admin', so a CI key that runs
// analyses cannot swap out the credential those analyses are charged to.
router.get('/provider-keys', getProviderKeys);
// Read-only view of what is left; no scope gate, since it discloses no credential.
router.get('/model-quota', getModelQuota);
router.get('/plan', getPlan);
// Starting a checkout charges nothing by itself; the buyer still confirms on Dodo's page.
router.post('/billing/checkout', startTeamCheckout);
// The portal, seat changes, and server-side plan upgrades can charge or cancel a
// subscription, so like provider keys they need 'admin': a CI key with read or write scope
// must not open or trigger them. Signed-in sessions hold every scope and are unaffected.
router.post('/billing/portal', requireScope('admin'), startBillingPortal);
router.post('/billing/upgrade/preview', requireScope('admin'), previewUpgradeToTeam);
router.post('/billing/upgrade', requireScope('admin'), upgradeToTeam);
router.post('/billing/team-seats/preview', requireScope('admin'), previewTeamSeats);
router.post('/billing/team-seats', requireScope('admin'), updateTeamSeats);
router.post('/provider-keys/verify', requireScope('admin'), validate(verifyProviderKeySchema), verifyProviderKey);
router.put('/provider-keys', requireScope('admin'), validate(providerKeyBodySchema), putProviderKey);
router.post('/provider-keys/:provider/refresh', requireScope('admin'), validate(providerParamSchema), refreshProviderKeyModels);
// Which of the user's own keys builds their search index. Changing it changes where their text is
// sent, so it needs 'admin' like the keys themselves.
router.get('/indexing', getIndexing);
router.put('/indexing', requireScope('admin'), validate(indexingChoiceSchema), putIndexing);
// Whether finalized work joins the shared pool, and whether drafts draw on it. It decides where a
// person's text can end up, so it needs 'admin' like the indexing choice.
router.get('/shared-knowledge', getSharedKnowledgeSettings);
router.put('/shared-knowledge', requireScope('admin'), validate(sharedKnowledgeSchema), putSharedKnowledgeSettings);
router.delete('/provider-keys/:provider', requireScope('admin'), validate(providerParamSchema), removeProviderKey);

export default router;
