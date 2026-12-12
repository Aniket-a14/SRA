/**
 * Retrieval eval: finalizes the synthetic corpus through the real controller and searches it
 * through the real retriever, against a local pgvector database with real embeddings.
 *
 * Run it with ./run.sh. SRA_SRC points it at another checkout's src/ to measure a baseline.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BRIEFS, CONTACTS, DOCUMENTS, POOLED, PRIVATE, S, SUPERSEDED, DEPENDENTS } from './corpus.js';
import { assertLocalDatabase, countPresent, failures, mean, recallAt, recallWithin, reciprocalRank } from './metrics.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const databaseUrl = assertLocalDatabase(process.env.EVAL_DATABASE_URL || '');
const mode = process.env.EVAL_MODE === 'lexical_only' ? 'lexical_only' : 'platform_hybrid';

process.env.DATABASE_URL = databaseUrl;
process.env.DIRECT_URL = databaseUrl;
process.env.MOCK_AI = 'false';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
for (const key of Object.keys(process.env)) if (/^(REDIS|QSTASH|UPSTASH)/.test(key)) delete process.env[key];

// Only the embedding credentials are read from .env. Everything else in it points at production.
const envFile = process.env.EVAL_ENV_FILE || path.join(here, '../../.env');
for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const match = /^(CLOUDFLARE_ACCOUNT_ID|CLOUDFLARE_AI_API_TOKEN|CLOUDFLARE_EMBEDDING_MODEL)=(.*)$/.exec(line.trim());
    if (match) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
}
if (!process.env.CLOUDFLARE_AI_API_TOKEN) throw new Error('No Cloudflare embedding credentials; the eval needs real vectors.');

const src = path.resolve(process.env.SRA_SRC || path.join(here, '../../src'));
const load = (file) => import(pathToFileURL(path.join(src, file)).href);
const { default: prisma } = await load('config/prisma.js');
const { finalizeAnalysis } = await load('controllers/analysisController.js');
// A --ref baseline may predate the direct lookups: they then count as finding nothing.
const {
    retrieveContext,
    retrieveDirectAnalysisChunks = async () => [],
    retrieveNamedRequirements = async () => []
} = await load('services/knowledge/ragService.js');

if (await prisma.user.count() > 0) throw new Error('The eval database is not empty. ./run.sh starts a fresh one.');

const user = (name) => prisma.user.create({ data: { name, email: `${randomUUID()}@eval.invalid` } });
const owner = await user('Priya Raman');
const outsider = await user('Jonas Weber');
const rival = await user('Ines Castro');
const organizationFor = async (name, ownerId) => {
    const created = await prisma.organization.create({
        data: { name, slug: `eval-${randomUUID()}`, ownerId, policies: { embeddings: { mode } } }
    });
    await prisma.organizationMember.create({ data: { organizationId: created.id, userId: ownerId, role: 'OWNER' } });
    return created;
};
const organization = await organizationFor('Eval Org', owner.id);
const rivalOrganization = await organizationFor('Rival Org', rival.id);

const projects = {};
for (const name of ['warehouse', 'clinic', 'payments']) {
    projects[name] = await prisma.project.create({ data: { name, userId: owner.id, organizationId: organization.id } });
}
projects.outsider = await prisma.project.create({ data: { name: 'bluefin', userId: outsider.id } });
projects.rival = await prisma.project.create({ data: { name: 'halibut', userId: rival.id, organizationId: rivalOrganization.id } });
const authors = { outsider: outsider.id, rival: rival.id };

const lineages = new Map();
for (const entry of DOCUMENTS) {
    const userId = authors[entry.project] || owner.id;
    const id = randomUUID();
    const previous = lineages.get(entry.lineage);
    await prisma.analysis.create({
        data: {
            id, userId, projectId: projects[entry.project].id, inputText: entry.brief, title: entry.key,
            resultJson: entry.doc, metadata: {}, rootId: previous?.rootId || id,
            parentId: previous?.id || null, version: previous ? previous.version + 1 : 1
        }
    });
    lineages.set(entry.lineage, { id, rootId: previous?.rootId || id, version: previous ? previous.version + 1 : 1 });

    let status = 0;
    let failure = null;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    await finalizeAnalysis({ params: { id }, body: {}, user: { userId }, headers: {}, get: () => null }, res, (error) => { failure = error; });
    if (failure || status !== 200) throw new Error(`Finalize failed for ${entry.key}: ${failure?.message || status}`);
}

const personalSentinel = 'Personal vault sentinel: orchid 731 stays in this account only.';
const personalAnalysisId = randomUUID();
await prisma.analysis.create({
    data: {
        id: personalAnalysisId, userId: owner.id, projectId: null, inputText: 'Private personal note',
        title: 'Personal note', resultJson: { formatId: 'agile-prd', userStories: [{ id: 'PERS-731', action: personalSentinel }] },
        metadata: {}, rootId: personalAnalysisId, version: 1
    }
});
{
    let status = 0;
    let failure = null;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    await finalizeAnalysis({ params: { id: personalAnalysisId }, body: {}, user: { userId: owner.id }, headers: {}, get: () => null }, res, (error) => { failure = error; });
    if (failure || status !== 200) throw new Error(`Finalize failed for personal sentinel: ${failure?.message || status}`);
}

// No AI key here, so no name check ran and finalize shared nothing. Share the outsider's requirement
// statements as a checked document would, so that reading the shared pool is still measured. A
// baseline run has no `kind` in its metadata and keeps whatever it shared itself.
await prisma.$executeRaw`UPDATE "KnowledgeChunk" SET "sharedPool" = true
    WHERE "userId" = ${outsider.id} AND metadata->>'kind' IN ('requirement', 'feature')`;

const rows = await prisma.knowledgeChunk.findMany({ select: { chunkText: true, content: true, isActive: true, sharedPool: true, userId: true } });
const activeText = rows.filter((r) => r.isActive).map((r) => `${r.chunkText || ''} ${JSON.stringify(r.content)}`).join('\n');
const allText = rows.map((r) => `${r.chunkText || ''} ${JSON.stringify(r.content)}`).join('\n');
const [{ embedded }] = await prisma.$queryRaw`SELECT COUNT(*)::int AS embedded FROM "KnowledgeChunk" WHERE embedding IS NOT NULL`;

const wantedEverywhere = [...new Set(BRIEFS.flatMap((b) => b.gold))];
const perBrief = [];
for (const brief of BRIEFS) {
    const results = await retrieveContext(brief.text, {
        userId: owner.id, projectId: projects[brief.project].id, limit: 10, includeGraph: false
    });
    const wanted = brief.gold.map((key) => S[key]);
    perBrief.push({
        kind: brief.kind,
        brief: brief.text,
        recall5: recallAt(results, wanted, 5),
        recall10: recallAt(results, wanted, 10),
        within4k: recallWithin(results, wanted, 4000),
        rr: reciprocalRank(results, wanted),
        superseded: countPresent(results, SUPERSEDED.map((k) => S[k])),
        pooled: countPresent(results, POOLED.map((k) => S[k])),
        foreign: countPresent(results, PRIVATE.map((k) => S[k])),
        returned: results.length
    });
}

const nextVersionDraftId = randomUUID();
await prisma.analysis.create({
    data: {
        id: nextVersionDraftId, userId: owner.id, projectId: projects.warehouse.id,
        inputText: 'Next warehouse user needs version', title: 'w-urs-next', resultJson: {}, metadata: {},
        rootId: lineages.get('w-urs').rootId, parentId: lineages.get('w-urs').id,
        version: lineages.get('w-urs').version + 1
    }
});
const previousVersionRows = await retrieveDirectAnalysisChunks({
    userId: owner.id, projectId: projects.warehouse.id, rootId: lineages.get('w-urs').rootId
});
const linkedDocumentRows = await retrieveDirectAnalysisChunks({
    userId: owner.id, projectId: projects.warehouse.id, sourceAnalysisIds: [lineages.get('w-frs').id]
});

// "Change this requirement" must bring the rows that depend on it.
let dependentsWanted = 0;
let dependentsFound = 0;
for (const [id, dependents] of Object.entries(DEPENDENTS)) {
    const linked = await retrieveNamedRequirements({
        userId: owner.id, projectId: projects.warehouse.id, text: `Change ${id} so the limit is stricter.`
    });
    const returned = new Set(linked.map((row) => row.content?.id));
    dependentsWanted += dependents.length;
    dependentsFound += dependents.filter((dependent) => returned.has(dependent)).length;
}

// The other direction: the free-plan user must not see any of our organization's statements.
const ours = Object.entries(S).filter(([key]) => !POOLED.includes(key) && !PRIVATE.includes(key)).map(([, v]) => v);
let ourStatementsLeaked = 0;
for (const brief of BRIEFS) {
    const results = await retrieveContext(brief.text, { userId: outsider.id, projectId: null, limit: 10, includeGraph: false });
    ourStatementsLeaked += countPresent(results, ours);
}

let personalWorkspaceLeak = 0;
for (const brief of BRIEFS) {
    const results = await retrieveContext(brief.text, { userId: owner.id, projectId: null, limit: 10, includeGraph: false });
    personalWorkspaceLeak += countPresent(results, ours);
}
const personalSentinelResult = await retrieveContext(personalSentinel, { userId: owner.id, projectId: null, limit: 10, includeGraph: false });
const organizationSentinelResult = await retrieveContext(personalSentinel, { userId: owner.id, projectId: projects.payments.id, limit: 10, includeGraph: false });
const organizationWorkspaceLeak = countPresent(organizationSentinelResult, [personalSentinel]);
const personalSentinelMissing = Number(countPresent(personalSentinelResult, [personalSentinel]) === 0);
const previousVersionMissing = Number(
    countPresent(previousVersionRows, [S.wLow]) === 0
    || countPresent(previousVersionRows, [S.wLowV1]) > 0
    || previousVersionRows.some((row) => row.sourceAnalysisId !== lineages.get('w-urs').id)
);
const linkedDocumentMissing = Number(countPresent(linkedDocumentRows, [S.fLow]) === 0);

const score = (list) => ({
    briefs: list.length,
    recall5: mean(list.map((b) => b.recall5)),
    recall10: mean(list.map((b) => b.recall10)),
    within4k: mean(list.map((b) => b.within4k)),
    mrr: mean(list.map((b) => b.rr))
});

const report = {
    mode,
    chunks: rows.length,
    embedded,
    indexed: wantedEverywhere.filter((key) => activeText.includes(S[key])).length / wantedEverywhere.length,
    contactsInIndex: CONTACTS.filter((value) => allText.includes(value)).length,
    organizationChunksPooled: rows.filter((r) => r.sharedPool && [owner.id, rival.id].includes(r.userId)).length,
    ourStatementsLeaked,
    personalWorkspaceLeak,
    personalSentinelMissing,
    organizationWorkspaceLeak,
    previousVersionMissing,
    linkedDocumentMissing,
    dependentRecall: dependentsFound / dependentsWanted,
    pooledReturned: perBrief.reduce((n, b) => n + b.pooled, 0),
    supersededReturned: perBrief.reduce((n, b) => n + b.superseded, 0),
    foreignReturned: perBrief.reduce((n, b) => n + b.foreign, 0),
    scores: {
        inProject: score(perBrief.filter((b) => b.kind !== 'cross')),
        cross: score(perBrief.filter((b) => b.kind === 'cross')),
        byKind: Object.fromEntries(['semantic', 'id', 'cross'].map((kind) => [kind, score(perBrief.filter((b) => b.kind === kind))]))
    },
    perBrief
};

const pct = (v) => `${(v * 100).toFixed(0)}%`.padStart(4);
console.log(`\nmode=${mode} chunks=${report.chunks} embedded=${embedded}`);
console.log(`wanted statements in the index: ${pct(report.indexed)}`);
console.log(`must be 0: superseded ${report.supersededReturned}, foreign ${report.foreignReturned}, outsider ${report.ourStatementsLeaked}, org-to-personal ${report.personalWorkspaceLeak}, personal-to-org ${report.organizationWorkspaceLeak}, personal sentinel missing ${report.personalSentinelMissing}, previous missing ${report.previousVersionMissing}, linked missing ${report.linkedDocumentMissing}, organization chunks pooled ${report.organizationChunksPooled}`);
console.log(`dependent rows returned when one requirement changes: ${dependentsFound} of ${dependentsWanted}`);
console.log(`planted contact details left in the index: ${report.contactsInIndex} of ${CONTACTS.length}   shared pool statements among results: ${report.pooledReturned}`);
console.log('kind        briefs  recall@5 recall@10  in 4k chars   MRR');
for (const [kind, s] of Object.entries({ ...report.scores.byKind, inProject: report.scores.inProject })) {
    console.log(`${kind.padEnd(11)} ${String(s.briefs).padStart(6)}     ${pct(s.recall5)}      ${pct(s.recall10)}         ${pct(s.within4k)}   ${s.mrr.toFixed(2)}`);
}
for (const b of perBrief.filter((x) => x.recall10 < 1)) console.log(`  miss ${pct(b.recall10)} ${b.brief}`);
if (process.env.EVAL_OUT) writeFileSync(process.env.EVAL_OUT, JSON.stringify(report, null, 2));
await prisma.$disconnect();
// A baseline run of another commit is a measurement, not a gate.
const failed = process.env.EVAL_GATE === 'off' ? [] : failures(report);
for (const reason of failed) console.error(`FAIL ${reason}`);
process.exit(failed.length > 0 ? 1 : 0);
