import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { ingestBriefArtifact } from './ingestService.js';
import { resolveEffectiveFormatSpec } from './templateService.js';
import { normalizeFormatDoc } from '../formats/normalize.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import { createNextVersion } from './versioning.js';
import { assertBaselineEditableInPlace } from './baselineService.js';
import { resetCollabEpochTx, publishRoomEvent } from './collabService.js';
import {
    assertAnalysisAccess,
    assertOrgCapability,
    assertProjectAccess,
    assertTeamAccess,
    invalidateProjectMembersCaches
} from '../utils/ownership.js';
import { resolveProviderKey } from './providers/providerKeyService.js';
import { getAdapter, DEFAULT_MODELS, normalizeProvider } from './providers/index.js';
import { validateFormatSpecV2, isValidFormatId, getFormatSpec } from '../formats/index.js';
import { extractCanonicalRequirements, extractEmbeddedReqId } from '../contracts/requirements.js';
import { buildRequirementSheet, mergeSheetRecords, reqIfToRecords, MATRIX_SHEET_NAME, ROW_KEY_HEADER } from '../contracts/sheet.js';
import { sanitizeSheetName } from '../contracts/xlsx.js';
import { clampOutputTokens, resolveOutputTokenLimits } from '../utils/llmGenerationConfig.js';

const REQ_ID_CAPTURE_RE = /\b([A-Z]{2,10}-\d+(?:\.\d+)*)\b/g;

function extractSourceIdsFromRows(rows = []) {
    const ids = new Set();
    for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const explicit = r['Requirement ID'] || r.reqId || r.ID || r.id;
        if (explicit && String(explicit).trim()) ids.add(String(explicit).trim());
    }
    return [...ids];
}

function extractSourceIdsFromText(text = '') {
    const ids = new Set();
    const matches = String(text || '').match(REQ_ID_CAPTURE_RE) || [];
    for (const m of matches) ids.add(m);
    return [...ids];
}

function buildIdPreservationReport(sourceIds = [], resultJson, spec) {
    // Requirement IDs and table row keys, exactly as an export of the result would list them.
    const preservedSet = new Set(buildRequirementSheet(resultJson, spec).rows.map((r) => r.reqId));
    for (const r of extractCanonicalRequirements(resultJson, spec)) preservedSet.add(r.reqId);

    const uniqueSource = [...new Set(sourceIds.filter(Boolean))];
    const preservedIds = uniqueSource.filter((id) => preservedSet.has(id));
    const missingIds = uniqueSource.filter((id) => !preservedSet.has(id));

    return {
        sourceCount: uniqueSource.length,
        preservedCount: preservedIds.length,
        preservedIds,
        missingIds,
        preservedRatio: uniqueSource.length === 0 ? 1 : preservedIds.length / uniqueSource.length
    };
}

const badRequest = (message, code) => Object.assign(new Error(message), { statusCode: 400, ...(code ? { code } : {}) });

/**
 * The format a file says it was written with: a JSON/YAML snapshot, or the workbook's
 * `_sra_meta` tab. Returns null when the file says nothing.
 */
function specFromFile(sd) {
    let candidate = null;
    let formatId = null;
    if (sd?.kind === 'json' || sd?.kind === 'yaml') {
        candidate = sd.parsed?.formatSpecSnapshot || null;
        formatId = sd.parsed?.formatId || null;
    } else if (sd?.kind === 'xlsx') {
        const meta = (sd.sheets || []).find((s) => s.name === '_sra_meta');
        const value = (key) => meta?.records?.find((r) => r.key === key)?.value || null;
        formatId = value('formatId');
        try {
            candidate = JSON.parse(value('specSnapshotJson'));
        } catch {
            candidate = null;
        }
    }
    const id = candidate?.id || formatId;
    if (!id) return null;

    if (isValidFormatId(id)) {
        const builtin = getFormatSpec(id);
        const sameSections = !Array.isArray(candidate?.sections)
            || candidate.sections.map((s) => s.id).join() === builtin.sections.map((s) => s.id).join();
        if (sameSections) return builtin;
    }
    const check = candidate ? validateFormatSpecV2(candidate) : null;
    if (check?.valid) return { ...check.normalizedSpec, custom: true };
    throw badRequest(`This file was written with the format "${id}", which could not be read from it. Choose a format or template for the import.`, 'UNKNOWN_FILE_FORMAT');
}

/** Split a parsed spreadsheet into requirement rows and table tabs, as the shared contract expects. */
function sheetInput(sd, spec) {
    if (sd.kind === 'csv' || sd.kind === 'tsv') return { rows: sd.records || [], tables: [] };
    if (sd.kind === 'reqif') return { rows: reqIfToRecords(sd), tables: [] };

    const sheets = (sd.sheets || []).filter((s) => !s.hidden && s.name !== '_sra_meta' && !/^document control$/i.test(s.name));
    const tableNames = new Set((spec.sections || [])
        .filter((s) => s.kind === 'table' || s.kind === 'traceability-matrix')
        .map((s) => sanitizeSheetName(s.title, new Set()).toLowerCase()));
    tableNames.add(MATRIX_SHEET_NAME.toLowerCase());
    const isTable = (s) => tableNames.has(s.name.toLowerCase());
    const requirements = sheets.find((s) => /^requirements$/i.test(s.name) && !isTable(s))
        || (sheets.some(isTable) ? null : sheets[0]);

    return {
        rows: requirements?.records || [],
        tables: sheets.filter((s) => s !== requirements).map((s) => ({ name: s.name, records: s.records }))
    };
}

function unappliedWarnings(unapplied) {
    if (unapplied.length === 0) return [];
    const shown = unapplied.slice(0, 10).map((u) => `${u.reqId || 'new row'} ${u.field}: ${u.reason}`);
    return [`${unapplied.length} value(s) could not be stored. ${shown.join('; ')}${unapplied.length > shown.length ? '; …' : ''}`];
}

function normalizeColId(header, idx) {
    const camel = String(header || `col_${idx + 1}`)
        .replace(/[^a-zA-Z0-9]+(.)/g, (_, chr) => chr.toUpperCase())
        .replace(/[^a-zA-Z0-9_]/g, '');
    return camel ? (camel[0].toLowerCase() + camel.slice(1)) : `col_${idx + 1}`;
}

function inferSpecFromStructured(filename, structuredData) {
    const baseName = String(filename || 'Imported Specification').replace(/\.[^.]+$/, '');
    const id = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'imported-spec';

    if (structuredData?.kind === 'xlsx') {
        const sheets = (structuredData.sheets || [])
            .filter((s) => !s.hidden && s.headers.length > 0)
            .map((s) => ({ ...s, headers: s.headers.filter((h) => h !== ROW_KEY_HEADER) }));
        const sections = [
            { id: 'overview', number: '1', title: 'Document Overview', kind: 'prose' }
        ];
        sheets.forEach((sheet, idx) => {
            if (/document control/i.test(sheet.name)) return;
            if (/traceability/i.test(sheet.name)) {
                sections.push({
                    id: normalizeColId(sheet.name, idx),
                    number: String(sections.length + 1),
                    title: sheet.name,
                    kind: 'traceability-matrix'
                });
                return;
            }
            sections.push({
                id: normalizeColId(sheet.name, idx),
                number: String(sections.length + 1),
                title: sheet.name,
                kind: 'table',
                columns: sheet.headers.map((h, cIdx) => ({
                    id: normalizeColId(h, cIdx),
                    label: h,
                    type: 'text',
                    ...(cIdx === 0 ? { required: true } : {})
                }))
            });
        });
        if (sections.length === 1) {
            sections.push({ id: 'requirements', number: '2', title: 'Requirements', kind: 'requirement-group', requirementModel: 'iso-29148' });
        }
        const validated = validateFormatSpecV2({ id, name: baseName, category: 'CUSTOM', tier: 'light', sections });
        return validated.normalizedSpec;
    }

    if (structuredData?.kind === 'csv' || structuredData?.kind === 'tsv') {
        const headers = structuredData.headers || [];
        const sections = [
            { id: 'overview', number: '1', title: 'Overview', kind: 'prose' },
            {
                id: 'importedRows',
                number: '2',
                title: 'Imported Specification Matrix',
                kind: 'table',
                columns: headers.length > 0
                    ? headers.map((h, cIdx) => ({ id: normalizeColId(h, cIdx), label: h, type: 'text', ...(cIdx === 0 ? { required: true } : {}) }))
                    : [{ id: 'item', label: 'Item', type: 'text', required: true }]
            }
        ];
        const validated = validateFormatSpecV2({ id, name: baseName, category: 'CUSTOM', tier: 'light', sections });
        return validated.normalizedSpec;
    }

    return validateFormatSpecV2({
        id,
        name: baseName,
        category: 'CUSTOM',
        tier: 'light',
        sections: [
            { id: 'overview', number: '1', title: 'Overview', kind: 'prose' },
            { id: 'requirements', number: '2', title: 'Requirements', kind: 'requirement-group', requirementModel: 'iso-29148' }
        ]
    }).normalizedSpec;
}

const COVERAGE_STATUSES = ['Covered', 'Partial', 'Pending', 'Suspect'];

function newImportDocument(spec, projectTitle) {
    return {
        formatId: spec.id,
        formatName: spec.name,
        projectTitle,
        revisionHistory: [{
            version: '1.0',
            date: new Date().toISOString().split('T')[0],
            description: 'Imported from existing specification',
            author: 'Import'
        }]
    };
}

function hydrateTextLinesIntoSpec(rawText, spec, baseTitle) {
    const lines = String(rawText || '').split(/\r?\n/);
    const groups = [];
    let currentGroup = { name: 'Imported Requirements', reqs: [] };

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const headingMatch = /^(?:#{1,3}\s+|\\(?:sub)?section\{([^}]+)\}|=+\s+)(.+)$/.exec(line);
        if (headingMatch) {
            const title = (headingMatch[1] || headingMatch[2] || '').replace(/\}$/, '').trim();
            if (currentGroup.reqs.length > 0) {
                groups.push(currentGroup);
            }
            if (title) currentGroup = { name: title, reqs: [] };
            continue;
        }
        const reqMatch = /^(?:[-*•]\s+|\d+\.\s+)?(?:\*\*)?([A-Z]{2,10}-\d+(?:\.\d+)*)(?:\*\*)?\s*[:-]\s*(.+)$/.exec(line);
        if (reqMatch) {
            currentGroup.reqs.push({
                id: reqMatch[1],
                description: reqMatch[2].trim(),
                verificationMethod: 'Test'
            });
        } else if (/^[-*•]\s+/.test(line) && line.length > 12) {
            const clean = line.replace(/^[-*•]\s+/, '').trim();
            currentGroup.reqs.push({
                id: `${spec.idPrefix || 'REQ'}-${currentGroup.reqs.length + 1}`,
                description: clean,
                verificationMethod: 'Test'
            });
        }
    }
    if (currentGroup.reqs.length > 0) groups.push(currentGroup);

    const out = newImportDocument(spec, baseTitle);

    const proseSec = spec.sections.find((s) => s.kind === 'prose' || s.kind === 'group');
    if (proseSec?.kind === 'prose') {
        out[proseSec.id] = lines.slice(0, 12).join('\n').slice(0, 2000);
    } else if (proseSec?.kind === 'group' && proseSec.fields?.[0]) {
        out[proseSec.id] = { [proseSec.fields[0].id]: lines.slice(0, 12).join('\n').slice(0, 2000) };
    }

    const reqGroupSec = spec.sections.find((s) => s.kind === 'requirement-group');
    const featSec = spec.sections.find((s) => s.kind === 'feature-list');
    if (reqGroupSec) {
        out[reqGroupSec.id] = groups.flatMap((g) => g.reqs);
    } else if (featSec) {
        out[featSec.id] = groups.map((g) => ({
            name: g.name,
            description: `Imported section: ${g.name}`,
            stimulusResponseSequences: [],
            functionalRequirements: g.reqs
        }));
    }

    return out;
}

export async function importExistingSrs({
    userId,
    filename,
    mimeType = null,
    base64Data = null,
    textData = null,
    projectId = null,
    teamId = null,
    organizationId = null,
    templateId = null,
    formatId = null,
    inferCustomTemplate = false,
    title = null,
    dryRun = false,
    suiteId = null,
    suiteSlotKey = null,
    modelProvider = null,
    modelName = null
}) {
    if (organizationId) {
        await assertOrgCapability(organizationId, userId, 'canCreateDocuments');
    }
    if (teamId) {
        await assertTeamAccess(teamId, userId, 'EDITOR');
        if (organizationId && typeof prisma.team?.findUnique === 'function') {
            const teamRow = await prisma.team.findUnique({ where: { id: teamId }, select: { id: true, organizationId: true } });
            if (!teamRow || teamRow.organizationId !== organizationId) {
                const err = new Error('Selected team does not belong to the target organization');
                err.statusCode = 403;
                throw err;
            }
        }
    }
    if (projectId) {
        const resolvedProj = await assertProjectAccess(projectId, userId, 'EDITOR');
        if (organizationId) {
            const projOrgId = resolvedProj?.project?.organizationId || resolvedProj?.project?.team?.organizationId || null;
            if (projOrgId !== organizationId) {
                const err = new Error('Selected project does not belong to the target organization');
                err.statusCode = 403;
                throw err;
            }
        }
    }
    if (!dryRun && suiteId && suiteSlotKey && typeof prisma.analysisSuite?.findUnique === 'function') {
        const { assertSuiteAccess } = await import('./suiteService.js').catch(() => ({}));
        const targetSuite = await prisma.analysisSuite.findUnique({
            where: { id: suiteId },
            select: { id: true, organizationId: true, blueprintSnapshot: true }
        });
        const slots = targetSuite?.blueprintSnapshot?.slots || [];
        if (!targetSuite || !slots.some((s) => s.slotKey === suiteSlotKey)) {
            const err = new Error(`Target suite slot '${suiteSlotKey}' not found`);
            err.statusCode = 404;
            throw err;
        }
        if ((targetSuite.organizationId || null) !== (organizationId || null)) {
            const err = new Error('Selected suite does not belong to the target workspace/organization');
            err.statusCode = 403;
            throw err;
        }
        void assertSuiteAccess;
    }

    const ingested = await ingestBriefArtifact({
        userId,
        projectId,
        filename,
        mimeType,
        base64Data,
        textData
    });

    const baseTitle = (title && String(title).trim())
        || String(filename || 'Imported Specification').replace(/\.[^.]+$/, '');

    const sd = ingested.structuredData;
    if (formatId && !templateId && !isValidFormatId(formatId)) {
        throw badRequest(`Unknown format "${formatId}"`, 'UNKNOWN_FORMAT');
    }

    let effectiveTemplate;
    const inferring = inferCustomTemplate && !templateId;
    const declared = !templateId && !formatId && !inferring ? specFromFile(sd) : null;
    if (inferring) {
        const inferred = inferSpecFromStructured(filename, sd);
        effectiveTemplate = {
            spec: { ...inferred, custom: true },
            templateId: null,
            templateVersion: 1,
            documentCategory: inferred.category || 'CUSTOM',
            isCustom: true
        };
    } else if (declared) {
        effectiveTemplate = {
            spec: declared,
            templateId: null,
            templateVersion: 1,
            documentCategory: declared.category || 'SRS',
            isCustom: Boolean(declared.custom)
        };
    } else {
        effectiveTemplate = await resolveEffectiveFormatSpec({
            formatId: formatId || undefined,
            templateId: templateId || undefined,
            userId
        });
    }

    const finalSpec = effectiveTemplate.spec;
    const warnings = [...(ingested.warnings || [])];
    let resultJson;
    let sourceIds;

    if (sd?.kind === 'json' || sd?.kind === 'yaml') {
        const parsed = sd.parsed;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw badRequest('The file must contain a single specification object');
        }
        const { formatSpecSnapshot: _replaced, ...content } = parsed;
        resultJson = {
            ...content,
            formatId: finalSpec.id,
            formatName: finalSpec.name,
            projectTitle: parsed.projectTitle || baseTitle
        };
        sourceIds = extractCanonicalRequirements(resultJson, finalSpec).map((r) => r.reqId);
    } else if (['xlsx', 'csv', 'tsv', 'reqif'].includes(sd?.kind)) {
        const input = sheetInput(sd, finalSpec);
        sourceIds = extractSourceIdsFromRows(input.rows);
        const built = mergeSheetRecords(
            newImportDocument(finalSpec, sd.title || baseTitle),
            finalSpec,
            { ...input, append: true }
        );
        resultJson = built.doc;
        warnings.push(...unappliedWarnings(built.unapplied));

        const controlSheet = (sd.sheets || []).find((s) => /^document control$/i.test(s.name));
        const titleRow = controlSheet?.records.find((r) => String(r.Field || r.field || '') === 'Project Title');
        if (titleRow && !title) resultJson.projectTitle = String(titleRow.Value || titleRow.value || '') || resultJson.projectTitle;

        // A ReqIF file from another tool carries links as relations rather than as matrix rows.
        const matrix = finalSpec.sections.find((s) => s.kind === 'traceability-matrix');
        if (matrix && sd.relations?.length > 0 && !(resultJson[matrix.id]?.length > 0)) {
            resultJson[matrix.id] = sd.relations.map((rel) => ({
                sourceReqId: rel.sourceReqId,
                targetReqId: rel.targetReqId,
                verificationId: '',
                coverageStatus: COVERAGE_STATUSES.find((v) => v.toLowerCase() === String(rel.relationType).toLowerCase()) || 'Pending',
                notes: rel.relationType || ''
            }));
        }
    } else {
        sourceIds = extractSourceIdsFromText(ingested.extractedText);
        resultJson = hydrateTextLinesIntoSpec(ingested.extractedText, finalSpec, baseTitle);
    }

    if (finalSpec.custom || effectiveTemplate.templateId) {
        resultJson.formatSpecSnapshot = finalSpec;
    }
    resultJson = normalizeFormatDoc(resultJson, finalSpec);
    const idPreservationReport = buildIdPreservationReport(sourceIds, resultJson, finalSpec);

    if (dryRun) {
        return {
            preview: true,
            spec: finalSpec,
            inferredCustomTemplate: Boolean(inferCustomTemplate),
            resultJson,
            idPreservationReport,
            warnings,
            artifactId: ingested.artifactId
        };
    }

    const created = await prisma.$transaction(async (tx) => {
        let resolvedProjectId = projectId || null;
        if (!resolvedProjectId) {
            const newProj = await tx.project.create({
                data: {
                    name: resultJson.projectTitle || baseTitle,
                    description: `Imported from ${filename}`,
                    userId,
                    ...(teamId ? { teamId } : {}),
                    ...(organizationId ? { organizationId } : {})
                }
            });
            resolvedProjectId = newProj.id;
        }

        const analysisId = crypto.randomUUID();
        const analysis = await tx.analysis.create({
            data: {
                id: analysisId,
                userId,
                projectId: resolvedProjectId,
                templateId: effectiveTemplate.templateId || null,
                templateVersion: effectiveTemplate.templateVersion || 1,
                documentCategory: effectiveTemplate.documentCategory || finalSpec.category || 'SRS',
                inputText: ingested.extractedText || `Imported from ${filename}`,
                resultJson,
                version: 1,
                rootId: analysisId,
                title: resultJson.projectTitle || baseTitle,
                status: 'COMPLETED',
                resultQuality: 'FULL',
                metadata: {
                    trigger: 'import',
                    source: 'imported_document',
                    importedFilename: filename,
                    importedSha256: ingested.sha256,
                    idPreservationReport,
                    promptSettings: {
                        format: finalSpec.id,
                        ...(modelProvider ? { modelProvider } : {}),
                        ...(modelName ? { modelName } : {})
                    }
                }
            }
        });

        await resetCollabEpochTx(tx, analysis.id, resultJson, userId);
        return analysis;
    });

    await invalidateProjectMembersCaches(created.projectId, userId);

    if (suiteId && suiteSlotKey) {
        const { attachAnalysisToSuiteSlot } = await import('./suiteService.js');
        await attachAnalysisToSuiteSlot(userId, suiteId, suiteSlotKey, { analysisId: created.id });
    }

    if (organizationId) {
        await auditOrgAction(userId, organizationId, 'ORG_DOCUMENT_IMPORTED', {
            analysisId: created.id,
            filename,
            formatId: finalSpec.id,
            preservedIds: idPreservationReport.preservedCount
        }, 'analysis', created.id);
    }

    return {
        preview: false,
        analysis: created,
        spec: finalSpec,
        idPreservationReport,
        warnings
    };
}

/** Merge a spreadsheet into a document and describe exactly what that does. */
function mergeIntoDocument(baseResultJson, spec, input) {
    const merged = mergeSheetRecords(baseResultJson, spec, input);
    const mergedResultJson = normalizeFormatDoc(merged.doc, spec);

    // Normalisation can replace a typed verification method with TBD; say so instead of
    // reporting the typed value as saved.
    const stored = new Map(extractCanonicalRequirements(mergedResultJson, spec).map((r) => [r.reqId, r.verificationMethod]));
    const unapplied = [...merged.unapplied];
    const modified = merged.modified.map((change) => {
        if (change.field !== 'verificationMethod') return change;
        const value = stored.get(change.reqId);
        if (!value || value.toLowerCase() === String(change.after).toLowerCase()) return change;
        unapplied.push({ reqId: change.reqId, field: change.field, reason: `"${change.after}" is not a verification method, stored as ${value}` });
        return { ...change, after: value };
    }).filter((change) => change.before !== change.after);

    const touched = new Set(modified.map((m) => m.reqId));
    return {
        mergedResultJson,
        diffSummary: {
            added: merged.added,
            modified,
            unchangedCount: Math.max(0, buildRequirementSheet(baseResultJson, spec).rows.length - touched.size),
            unapplied
        }
    };
}

export async function importMergeAnalysis({
    userId,
    analysisId,
    filename,
    mimeType = null,
    base64Data = null,
    textData = null,
    dryRun = false,
    inPlace = false
}) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    if (analysis.isFinalized) {
        const err = new Error('Finalized analyses cannot be edited in place; set inPlace=false to create a new version.');
        if (inPlace) {
            err.statusCode = 409;
            err.code = 'ANALYSIS_FINALIZED';
            throw err;
        }
    }

    const ingested = await ingestBriefArtifact({
        userId,
        projectId: analysis.projectId,
        filename,
        mimeType,
        base64Data,
        textData
    });

    const sd = ingested.structuredData;
    if (!['xlsx', 'csv', 'tsv', 'reqif'].includes(sd?.kind)) {
        throw badRequest('import-merge requires an .xlsx, .csv, .tsv, or .reqif structured file');
    }

    const effective = await resolveEffectiveFormatSpec({
        formatId: analysis.resultJson?.formatId,
        formatSpecSnapshot: analysis.resultJson?.formatSpecSnapshot,
        templateId: analysis.templateId,
        userId
    });

    const { mergedResultJson, diffSummary } = mergeIntoDocument(
        analysis.resultJson || {},
        effective.spec,
        sheetInput(sd, effective.spec)
    );
    const unchanged = diffSummary.added.length === 0 && diffSummary.modified.length === 0;

    if (dryRun) {
        return { preview: true, unchanged, diffSummary, mergedResultJson };
    }
    // Nothing to save: an identical version would only bury the history.
    if (unchanged) {
        return { preview: false, unchanged: true, analysis, diffSummary };
    }

    const saved = await prisma.$transaction(async (tx) => {
        if (inPlace) {
            await assertBaselineEditableInPlace(analysis.id, tx);
            if (!analysis.isFinalized) {
                const row = await tx.analysis.update({
                    where: { id: analysis.id },
                    data: { resultJson: mergedResultJson }
                });
                await resetCollabEpochTx(tx, row.id, mergedResultJson, userId);
                return row;
            }
        }
        const rootId = analysis.rootId || analysis.id;
        const created = await createNextVersion(tx, rootId, (nextVersion) => ({
            userId,
            inputText: analysis.inputText,
            resultJson: mergedResultJson,
            version: nextVersion,
            title: analysis.title || `Version ${nextVersion}`,
            rootId,
            parentId: analysis.id,
            projectId: analysis.projectId,
            templateId: analysis.templateId || null,
            templateVersion: analysis.templateVersion || 1,
            documentCategory: analysis.documentCategory || null,
            suiteId: analysis.suiteId || null,
            suiteSlotKey: analysis.suiteSlotKey || null,
            metadata: {
                ...(analysis.metadata || {}),
                trigger: 'import_merge',
                mergedFilename: filename,
                mergeSummary: { added: diffSummary.added.length, modified: diffSummary.modified.length }
            }
        }));
        return created;
    });

    await invalidateProjectMembersCaches(analysis.projectId, userId);
    await publishRoomEvent(analysisId, {
        type: inPlace ? 'epoch_reset' : 'head_changed',
        analysisId,
        newAnalysisId: saved.id,
        actorId: userId
    });

    return { preview: false, analysis: saved, diffSummary };
}

export async function evolveAnalysis({
    userId,
    analysisId,
    changeRequest,
    dryRun = false
}) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    const effective = await resolveEffectiveFormatSpec({
        formatId: analysis.resultJson?.formatId,
        formatSpecSnapshot: analysis.resultJson?.formatSpecSnapshot,
        templateId: analysis.templateId,
        userId
    });

    const baseDoc = structuredClone(analysis.resultJson || {});
    // MOCK_AI is the only case that edits without a model. A failed model call is an error:
    // pasting the instruction into the document as a requirement is not an answer to it.
    const baseIds = storedIds(baseDoc, effective.spec);
    const attempt = async (dropped) => {
        const proposed = process.env.MOCK_AI === 'true'
            ? applyDeterministicDelta(baseDoc, effective.spec, changeRequest)
            : await requestEvolvedDocument({ userId, analysis, spec: effective.spec, baseDoc, changeRequest, dropped });
        const updatedDoc = normalizeFormatDoc(proposed, effective.spec);
        const idPreservationReport = buildIdPreservationReport(baseIds, updatedDoc, effective.spec);
        const lost = idPreservationReport.missingIds.filter((id) => !mentions(changeRequest, id));
        return { updatedDoc, idPreservationReport, lost };
    };

    // Smaller models often return only the new items of a list. Say which ones went missing and
    // ask once more before refusing.
    let result = await attempt([]);
    if (result.lost.length > 0) result = await attempt(result.lost);
    const { updatedDoc, idPreservationReport, lost } = result;
    if (lost.length > 0) {
        const err = new Error(`The proposed change drops ${lost.length} item(s) the request did not mention: ${lost.slice(0, 10).join(', ')}. Nothing was saved. To remove them, name their IDs in the request.`);
        err.statusCode = 422;
        err.code = 'REQUIREMENT_IDS_LOST';
        err.missingIds = lost;
        throw err;
    }

    if (dryRun) {
        return { preview: true, resultJson: updatedDoc, idPreservationReport };
    }

    const rootId = analysis.rootId || analysis.id;
    // createNextVersion takes an advisory lock and savepoints, which need a transaction.
    const nextAnalysis = await prisma.$transaction((tx) => createNextVersion(tx, rootId, (nextVersion) => ({
        userId,
        inputText: `${analysis.inputText}\n\n[Change Request v${nextVersion}]\n${changeRequest}`,
        resultJson: updatedDoc,
        version: nextVersion,
        title: analysis.title || `Version ${nextVersion}`,
        rootId,
        parentId: analysis.id,
        projectId: analysis.projectId,
        templateId: analysis.templateId || null,
        templateVersion: analysis.templateVersion || 1,
        documentCategory: analysis.documentCategory || null,
        suiteId: analysis.suiteId || null,
        suiteSlotKey: analysis.suiteSlotKey || null,
        metadata: {
            ...(analysis.metadata || {}),
            trigger: 'evolve',
            changeRequest,
            idPreservationReport
        }
    })));

    await invalidateProjectMembersCaches(analysis.projectId, userId);
    await publishRoomEvent(analysisId, {
        type: 'head_changed',
        analysisId,
        newAnalysisId: nextAnalysis.id,
        actorId: userId
    });

    return { preview: false, analysis: nextAnalysis, idPreservationReport };
}

/** IDs the document states itself (not ones derived from wording, which a rewrite changes). */
function storedIds(doc, spec) {
    const ids = extractCanonicalRequirements(doc, spec, { withRefs: true })
        .filter(({ ref }) => {
            const item = ref.container[ref.index];
            return typeof item === 'string' ? Boolean(extractEmbeddedReqId(item)) : Boolean(item?.id || item?.reqId);
        })
        .map((r) => r.reqId);
    for (const section of spec.sections || []) {
        if (section.kind !== 'table' || !Array.isArray(doc?.[section.id])) continue;
        const key = section.columns?.[0]?.id;
        for (const row of doc[section.id]) {
            const value = String(row?.[key] ?? '').trim();
            if (/^[A-Z]{1,10}(?:-[A-Z]{1,10})*-?\d+(?:\.\d+)*$/.test(value)) ids.push(value);
        }
    }
    return ids;
}

/** Whether `text` names `id` itself, so that REQ-1 is not read out of REQ-12. */
function mentions(text, id) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Za-z0-9-])${escaped}(?![A-Za-z0-9-]|\\.\\d)`, 'i').test(String(text));
}

const CHARS_PER_TOKEN = 3;

async function requestEvolvedDocument({ userId, analysis, spec, baseDoc, changeRequest, dropped = [] }) {
    const settings = analysis.metadata?.promptSettings || {};
    const cfg = await resolveProviderKey(userId, settings.modelProvider, settings.modelName, {
        organizationId: analysis.project?.organizationId || analysis.project?.team?.organizationId || analysis.organizationId || null
    });
    const provider = normalizeProvider(cfg.provider);
    const adapter = getAdapter(provider, cfg.apiKey);

    const { formatSpecSnapshot: _snapshot, diff: _diff, qualityAudit: _audit, ...content } = baseDoc;
    const correction = dropped.length
        ? `\n\nYour previous answer removed these items, which the change request does not name: ${dropped.join(', ')}. Return every list you change in full: all of its existing items plus your edits.`
        : '';
    const prompt = `Apply this change request to the specification below.\n\nCHANGE REQUEST:\n${changeRequest}\n\nCURRENT SPECIFICATION (JSON):\n${JSON.stringify(content)}${correction}`;
    if (cfg.inputTokenLimit && prompt.length / CHARS_PER_TOKEN > cfg.inputTokenLimit) {
        const err = new Error('This specification is too large for the selected model to read in full. Choose a model with a larger context window.');
        err.statusCode = 422;
        err.code = 'DOCUMENT_TOO_LARGE';
        throw err;
    }

    const reply = await adapter.generateContent({
        prompt,
        systemInstruction: 'Return a JSON object holding only the top-level keys you changed, each with its complete new value in the same shape: a list you return holds all of its existing items, unchanged ones included. Never renumber or drop requirements the request does not name.',
        modelName: cfg.modelName || DEFAULT_MODELS[provider],
        maxOutputTokens: clampOutputTokens(resolveOutputTokenLimits(cfg.outputTokenLimit).srsRequirements, cfg.outputTokenLimit),
        jsonMode: true
    });

    const invalid = (message) => Object.assign(new Error(`${message} Nothing was saved.`), { statusCode: 422, code: 'EVOLVE_INVALID_RESPONSE' });
    let parsed;
    try {
        parsed = JSON.parse(String(reply || '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
    } catch {
        throw invalid('The model did not return valid JSON.');
    }
    const editable = new Set([...(spec.sections || []).map((s) => s.id), ...Object.keys(content), 'projectTitle']);
    editable.delete('formatId');
    editable.delete('formatName');
    const changes = Object.entries(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
        .filter(([key]) => editable.has(key));
    if (changes.length === 0) throw invalid('The model returned no section of this specification.');
    return { ...baseDoc, ...Object.fromEntries(changes) };
}

function applyDeterministicDelta(baseDoc, spec, changeRequest) {
    const out = structuredClone(baseDoc || {});
    const reqGroup = spec.sections.find((s) => s.kind === 'requirement-group');
    const featSec = spec.sections.find((s) => s.kind === 'feature-list');
    const prefix = spec.idPrefix || 'CHG';
    const nextItem = {
        id: `${prefix}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
        description: String(changeRequest || '').trim(),
        verificationMethod: 'Test',
        priority: 'High'
    };
    if (reqGroup) {
        out[reqGroup.id] = [...(Array.isArray(out[reqGroup.id]) ? out[reqGroup.id] : []), nextItem];
    } else if (featSec) {
        const list = Array.isArray(out[featSec.id]) ? out[featSec.id] : [];
        list.push({
            name: 'Change Request Addition',
            description: String(changeRequest || '').slice(0, 120),
            stimulusResponseSequences: [],
            functionalRequirements: [nextItem]
        });
        out[featSec.id] = list;
    }
    return out;
}
