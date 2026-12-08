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
import { validateFormatSpecV2 } from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';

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
    const extracted = extractCanonicalRequirements(resultJson, spec);
    const preservedSet = new Set(extracted.map((r) => r.reqId));

    // Also include table row IDs & traceability IDs
    for (const sec of spec?.sections || []) {
        if (sec.kind === 'table' && Array.isArray(resultJson?.[sec.id])) {
            for (const row of resultJson[sec.id]) {
                const candidate = row?.id || row?.stepId || row?.tcId || row?.reqId;
                if (candidate) preservedSet.add(String(candidate));
            }
        }
    }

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
        const sheets = (structuredData.sheets || []).filter((s) => !s.hidden && s.headers.length > 0);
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

function pickRecordField(rec, candidates = []) {
    if (!rec || typeof rec !== 'object') return '';
    const entryByLower = new Map(Object.entries(rec).map(([k, v]) => [k.trim().toLowerCase(), v]));
    for (const c of candidates) {
        const val = entryByLower.get(c.toLowerCase());
        if (val !== undefined && val !== null && String(val).trim() !== '') {
            return String(val).trim();
        }
    }
    return '';
}

function hydrateStructuredRowsIntoSpec(records, spec, baseTitle) {
    const out = {
        formatId: spec.id,
        formatName: spec.name,
        projectTitle: baseTitle,
        revisionHistory: [{
            version: '1.0',
            date: new Date().toISOString().split('T')[0],
            description: 'Imported from existing specification',
            author: 'Import'
        }]
    };

    const tableSection = spec.sections.find((s) => s.kind === 'table');
    const reqGroupSection = spec.sections.find((s) => s.kind === 'requirement-group');
    const featSection = spec.sections.find((s) => s.kind === 'feature-list');
    const storiesSection = spec.sections.find((s) => s.kind === 'user-stories');

    if (tableSection && (!reqGroupSection && !featSection)) {
        const cols = tableSection.columns || [];
        out[tableSection.id] = records.map((rec) => {
            const row = {};
            for (const col of cols) {
                const val = rec[col.label] ?? rec[col.id] ?? '';
                row[col.id] = val;
            }
            return row;
        });
        return out;
    }

    const customAttrIds = (spec.customAttributes || []).map((a) => a.id);
    const items = records.map((rec, idx) => {
        const reqId = pickRecordField(rec, ['Requirement ID', 'Req ID', 'ID', 'reqId']) || `${spec.idPrefix || 'REQ'}-${idx + 1}`;
        const description = pickRecordField(rec, ['Description', 'Requirement', 'Statement', 'Title', 'Summary', 'Text']);
        const rationale = pickRecordField(rec, ['Rationale', 'Reason', 'Business Justification']);
        const verificationMethod = pickRecordField(rec, ['Verification Method', 'Verification', 'Method']);
        const fitCriterion = pickRecordField(rec, ['Fit Criterion', 'Acceptance Criteria']);
        const priority = pickRecordField(rec, ['Priority', 'Criticality']);
        const source = pickRecordField(rec, ['Source', 'Origin']);
        const sectionLabel = pickRecordField(rec, ['Section / Feature', 'Section', 'Feature', 'Category']) || 'Imported Requirements';

        const customAttributes = {};
        for (const attr of [...(spec.customAttributes || []), ...((reqGroupSection || featSection)?.customAttributes || [])]) {
            const val = pickRecordField(rec, [attr.label || '', attr.id]);
            if (val) customAttributes[attr.id] = val;
        }

        return {
            reqId,
            sectionLabel,
            item: spec.requirementModel === 'ieee' && !reqGroupSection && customAttrIds.length === 0
                ? `${reqId}: ${description}`
                : {
                    id: reqId,
                    description: description || `${reqId} specification item`,
                    ...(rationale ? { rationale } : {}),
                    ...(verificationMethod ? { verificationMethod } : {}),
                    ...(fitCriterion ? { fitCriterion } : {}),
                    ...(priority ? { priority } : {}),
                    ...(source ? { source } : {}),
                    ...(Object.keys(customAttributes).length > 0 ? { customAttributes } : {})
                }
        };
    });

    if (reqGroupSection) {
        out[reqGroupSection.id] = items.map((x) => (typeof x.item === 'string' ? { id: x.reqId, description: x.item } : x.item));
        return out;
    }

    if (featSection) {
        const grouped = new Map();
        for (const entry of items) {
            const groupName = entry.sectionLabel.includes(' / ')
                ? entry.sectionLabel.split(' / ').slice(1).join(' / ')
                : entry.sectionLabel;
            if (!grouped.has(groupName)) grouped.set(groupName, []);
            grouped.get(groupName).push(entry.item);
        }
        out[featSection.id] = [...grouped.entries()].map(([name, functionalRequirements]) => ({
            name,
            description: `Imported requirement group: ${name}`,
            stimulusResponseSequences: [],
            functionalRequirements
        }));
        return out;
    }

    if (storiesSection) {
        out[storiesSection.id] = items.map((x) => ({
            id: x.reqId,
            role: 'User',
            action: typeof x.item === 'string' ? x.item : x.item.description,
            benefit: 'Satisfy imported requirement',
            acceptanceCriteria: []
        }));
        return out;
    }

    return out;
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

    const out = {
        formatId: spec.id,
        formatName: spec.name,
        projectTitle: baseTitle,
        revisionHistory: [{
            version: '1.0',
            date: new Date().toISOString().split('T')[0],
            description: 'Imported from existing specification',
            author: 'Import'
        }]
    };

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

    let effectiveTemplate = null;
    let inferredSpec = null;

    if (inferCustomTemplate && !templateId) {
        inferredSpec = inferSpecFromStructured(filename, ingested.structuredData);
        effectiveTemplate = {
            spec: { ...inferredSpec, custom: true },
            templateId: null,
            templateVersion: 1,
            documentCategory: inferredSpec.category || 'CUSTOM',
            isCustom: true
        };
    } else {
        effectiveTemplate = await resolveEffectiveFormatSpec({
            formatId: formatId || undefined,
            templateId: templateId || undefined,
            userId
        });
    }

    const spec = effectiveTemplate.spec;
    let resultJson = null;
    let sourceIds = [];
    const sd = ingested.structuredData;

    if (sd?.kind === 'json' || sd?.kind === 'yaml') {
        const parsed = sd.parsed;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            if (parsed.formatSpecSnapshot && !templateId && !formatId) {
                const check = validateFormatSpecV2(parsed.formatSpecSnapshot);
                if (check.valid) {
                    inferredSpec = check.normalizedSpec;
                }
            }
            const activeSpec = inferredSpec || spec;
            resultJson = {
                ...parsed,
                formatId: activeSpec.id,
                formatName: activeSpec.name,
                projectTitle: parsed.projectTitle || baseTitle,
                ...(inferredSpec ? { formatSpecSnapshot: inferredSpec } : {})
            };
            sourceIds = extractCanonicalRequirements(resultJson, activeSpec).map((r) => r.reqId);
        }
    } else if (sd?.kind === 'xlsx') {
        const sheets = sd.sheets || [];
        const metaSheet = sheets.find((s) => s.name === '_sra_meta');
        if (metaSheet) {
            const snapRow = metaSheet.records?.find((r) => r.key === 'specSnapshotJson');
            if (snapRow?.value && !templateId && !formatId && !inferCustomTemplate) {
                try {
                    const parsedSnap = JSON.parse(snapRow.value);
                    const check = validateFormatSpecV2(parsedSnap);
                    if (check.valid) inferredSpec = check.normalizedSpec;
                } catch { /* ignore */ }
            }
        }
        const activeSpec = inferredSpec || spec;
        const reqSheet = sheets.find((s) => /^requirements$/i.test(s.name))
            || sheets.find((s) => !s.hidden && !/^document control$/i.test(s.name) && !/^traceability/i.test(s.name));
        const rows = reqSheet?.records || [];
        sourceIds = extractSourceIdsFromRows(rows);
        resultJson = hydrateStructuredRowsIntoSpec(rows, activeSpec, baseTitle);

        // Also copy Document Control prose + table sheets + Traceability Matrix sheet
        const controlSheet = sheets.find((s) => /^document control$/i.test(s.name));
        if (controlSheet) {
            const docCtrlMap = new Map(controlSheet.records.map((r) => [String(r.Field || r.field || ''), String(r.Value || r.value || '')]));
            if (docCtrlMap.get('Project Title')) resultJson.projectTitle = docCtrlMap.get('Project Title');
        }
        const traceSheet = sheets.find((s) => /^traceability matrix$/i.test(s.name));
        const rtmSec = activeSpec.sections.find((s) => s.kind === 'traceability-matrix');
        if (traceSheet && rtmSec) {
            resultJson[rtmSec.id] = traceSheet.records.map((r) => ({
                sourceReqId: r['Source Req ID'] || r.sourceReqId || '',
                targetReqId: r['Target Req ID'] || r.targetReqId || '',
                verificationId: r['Verification ID'] || r.verificationId || '',
                coverageStatus: r['Coverage Status'] || r.coverageStatus || 'Pending',
                notes: r.Notes || r.notes || ''
            }));
        }
        for (const sec of activeSpec.sections) {
            if (sec.kind === 'table') {
                const matchSheet = sheets.find((s) => s.name.toLowerCase() === sec.title.toLowerCase());
                if (matchSheet) {
                    const cols = sec.columns || [];
                    resultJson[sec.id] = matchSheet.records.map((r) => {
                        const row = {};
                        for (const c of cols) {
                            row[c.id] = r[c.label] ?? r[c.id] ?? '';
                        }
                        return row;
                    });
                }
            }
        }
    } else if (sd?.kind === 'csv' || sd?.kind === 'tsv') {
        const rows = sd.records || [];
        sourceIds = extractSourceIdsFromRows(rows);
        resultJson = hydrateStructuredRowsIntoSpec(rows, spec, baseTitle);
    } else if (sd?.kind === 'reqif') {
        const reqs = sd.requirements || [];
        sourceIds = reqs.map((r) => r.reqId).filter(Boolean);
        const rows = reqs.map((r) => ({
            reqId: r.reqId,
            section: r.sectionTitle,
            description: r.description,
            rationale: r.rationale,
            verificationMethod: r.verificationMethod,
            fitCriterion: r.fitCriterion,
            priority: r.priority,
            source: r.source,
            ...r.attributes
        }));
        resultJson = hydrateStructuredRowsIntoSpec(rows, spec, sd.title || baseTitle);
        const rtmSec = spec.sections.find((s) => s.kind === 'traceability-matrix');
        if (rtmSec && Array.isArray(sd.relations) && sd.relations.length > 0) {
            resultJson[rtmSec.id] = sd.relations.map((rel) => ({
                sourceReqId: rel.sourceReqId,
                targetReqId: rel.targetReqId,
                coverageStatus: rel.relationType || 'Covered'
            }));
        }
    } else {
        sourceIds = extractSourceIdsFromText(ingested.extractedText);
        resultJson = hydrateTextLinesIntoSpec(ingested.extractedText, spec, baseTitle);
    }

    const finalSpec = inferredSpec || spec;
    if (finalSpec.custom || effectiveTemplate.templateId || inferCustomTemplate) {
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
            warnings: ingested.warnings || [],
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
        warnings: ingested.warnings || []
    };
}

function applyRowUpdatesToResultJson(baseResultJson, spec, incomingRows) {
    const updated = structuredClone(baseResultJson || {});
    const byReqId = new Map();
    for (const rec of incomingRows) {
        const rid = pickRecordField(rec, ['Requirement ID', 'Req ID', 'ID', 'reqId']);
        if (rid) byReqId.set(rid, rec);
    }

    const added = [];
    const modified = [];
    const touchedIds = new Set();

    const applyFields = (targetObj, incomingRec, rid) => {
        const desc = pickRecordField(incomingRec, ['Description', 'Requirement', 'Statement']);
        const rationale = pickRecordField(incomingRec, ['Rationale']);
        const verificationMethod = pickRecordField(incomingRec, ['Verification Method', 'Verification']);
        const fitCriterion = pickRecordField(incomingRec, ['Fit Criterion']);
        const priority = pickRecordField(incomingRec, ['Priority']);
        const source = pickRecordField(incomingRec, ['Source']);

        const updates = [
            ['description', desc],
            ['rationale', rationale],
            ['verificationMethod', verificationMethod],
            ['fitCriterion', fitCriterion],
            ['priority', priority],
            ['source', source]
        ];
        for (const [key, nextVal] of updates) {
            if (nextVal && String(targetObj[key] || '') !== nextVal) {
                modified.push({ reqId: rid, field: key, before: targetObj[key] || '', after: nextVal });
                targetObj[key] = nextVal;
            }
        }
    };

    for (const sec of spec.sections || []) {
        if (sec.kind === 'feature-list' && Array.isArray(updated[sec.id])) {
            for (const feat of updated[sec.id]) {
                if (!Array.isArray(feat.functionalRequirements)) continue;
                feat.functionalRequirements.forEach((req, idx) => {
                    if (typeof req === 'object' && req !== null && req.id && byReqId.has(req.id)) {
                        touchedIds.add(req.id);
                        applyFields(req, byReqId.get(req.id), req.id);
                    } else if (typeof req === 'string') {
                        const m = /^([A-Z]{2,10}-\d+(?:\.\d+)*)\s*[:-]\s*(.+)$/.exec(req);
                        if (m && byReqId.has(m[1])) {
                            const incomingDesc = pickRecordField(byReqId.get(m[1]), ['Description', 'Requirement']);
                            touchedIds.add(m[1]);
                            if (incomingDesc && incomingDesc !== m[2].trim()) {
                                modified.push({ reqId: m[1], field: 'description', before: m[2].trim(), after: incomingDesc });
                                feat.functionalRequirements[idx] = `${m[1]}: ${incomingDesc}`;
                            }
                        }
                    }
                });
            }
        } else if (sec.kind === 'requirement-group' && Array.isArray(updated[sec.id])) {
            for (const req of updated[sec.id]) {
                if (req && typeof req === 'object' && req.id && byReqId.has(req.id)) {
                    touchedIds.add(req.id);
                    applyFields(req, byReqId.get(req.id), req.id);
                }
            }
        }
    }

    // Append genuinely new IDs not yet present in document
    const appendTarget = spec.sections.find((s) => s.kind === 'requirement-group')
        || spec.sections.find((s) => s.kind === 'feature-list');
    for (const [rid, rec] of byReqId.entries()) {
        if (touchedIds.has(rid)) continue;
        const desc = pickRecordField(rec, ['Description', 'Requirement', 'Statement']);
        if (!desc) continue;
        const newItem = {
            id: rid,
            description: desc,
            rationale: pickRecordField(rec, ['Rationale']) || undefined,
            verificationMethod: pickRecordField(rec, ['Verification Method', 'Verification']) || undefined,
            fitCriterion: pickRecordField(rec, ['Fit Criterion']) || undefined,
            priority: pickRecordField(rec, ['Priority']) || undefined,
            source: pickRecordField(rec, ['Source']) || undefined
        };
        if (appendTarget?.kind === 'requirement-group') {
            updated[appendTarget.id] = [...(Array.isArray(updated[appendTarget.id]) ? updated[appendTarget.id] : []), newItem];
            added.push({ reqId: rid, description: desc });
        } else if (appendTarget?.kind === 'feature-list') {
            const list = Array.isArray(updated[appendTarget.id]) ? updated[appendTarget.id] : [];
            if (list.length === 0) {
                list.push({ name: 'Added Requirements', description: 'Merged via spreadsheet import', stimulusResponseSequences: [], functionalRequirements: [newItem] });
            } else {
                list[list.length - 1].functionalRequirements = [
                    ...(list[list.length - 1].functionalRequirements || []),
                    newItem
                ];
            }
            updated[appendTarget.id] = list;
            added.push({ reqId: rid, description: desc });
        }
    }

    const totalBefore = extractCanonicalRequirements(baseResultJson, spec).length;
    const touchedUnique = new Set(modified.map((m) => m.reqId));
    return {
        mergedResultJson: normalizeFormatDoc(updated, spec),
        diffSummary: {
            added,
            modified,
            unchangedCount: Math.max(0, totalBefore - touchedUnique.size)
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
    let incomingRows;
    if (sd?.kind === 'xlsx') {
        const reqSheet = (sd.sheets || []).find((s) => /^requirements$/i.test(s.name))
            || (sd.sheets || []).find((s) => !s.hidden && !/^document control$/i.test(s.name));
        incomingRows = reqSheet?.records || [];
    } else if (sd?.kind === 'csv' || sd?.kind === 'tsv') {
        incomingRows = sd.records || [];
    } else if (sd?.kind === 'reqif') {
        incomingRows = (sd.requirements || []).map((r) => ({
            reqId: r.reqId,
            description: r.description,
            rationale: r.rationale,
            verificationMethod: r.verificationMethod,
            fitCriterion: r.fitCriterion,
            priority: r.priority
        }));
    } else {
        const err = new Error('import-merge requires an .xlsx, .csv, .tsv, or .reqif structured file');
        err.statusCode = 400;
        throw err;
    }

    const effective = await resolveEffectiveFormatSpec({
        formatId: analysis.resultJson?.formatId,
        formatSpecSnapshot: analysis.resultJson?.formatSpecSnapshot,
        templateId: analysis.templateId,
        userId
    });

    const { mergedResultJson, diffSummary } = applyRowUpdatesToResultJson(
        analysis.resultJson || {},
        effective.spec,
        incomingRows
    );

    if (dryRun) {
        return { preview: true, diffSummary, mergedResultJson };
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

    if (diffSummary.modified.length > 0 && analysis.suiteId && typeof prisma.crossDocRequirementTrace?.updateMany === 'function') {
        const modifiedIds = [...new Set(diffSummary.modified.map((m) => m.reqId))];
        await prisma.crossDocRequirementTrace.updateMany({
            where: {
                suiteId: analysis.suiteId,
                upstreamAnalysisId: analysis.id,
                upstreamReqId: { in: modifiedIds }
            },
            data: { isSuspect: true, suspectReason: `Modified via import-merge (${filename})` }
        }).catch(() => {});
    }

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
    const beforeReqs = extractCanonicalRequirements(baseDoc, effective.spec);
    let updatedDoc = baseDoc;

    if (process.env.MOCK_AI !== 'true') {
        try {
            const settings = analysis.metadata?.promptSettings || {};
            const cfg = await resolveProviderKey(userId, settings.modelProvider, settings.modelName, {
                organizationId: analysis.project?.organizationId || analysis.project?.team?.organizationId || analysis.organizationId || null
            });
            const provider = normalizeProvider(cfg.provider);
            const adapter = getAdapter(provider, cfg.apiKey);
            const rawReply = await adapter.generateContent({
                prompt: `Apply this change request to the JSON specification while keeping ALL untouched requirement IDs verbatim:\n\nCHANGE REQUEST:\n${changeRequest}\n\nCURRENT SPEC:\n${JSON.stringify(baseDoc).slice(0, 32000)}`,
                systemInstruction: 'Return valid JSON matching the exact input schema. Never renumber or drop untouched requirements.',
                modelName: cfg.modelName || DEFAULT_MODELS[provider],
                maxOutputTokens: 8192
            });
            const cleaned = String(rawReply || '').replace(/^```json\s*|\s*```$/g, '').trim();
            const parsed = JSON.parse(cleaned);
            if (parsed && typeof parsed === 'object') {
                updatedDoc = { ...baseDoc, ...parsed };
            }
        } catch {
            // Deterministic structured fallback below preserves existing doc and appends delta requirement.
            updatedDoc = applyDeterministicDelta(baseDoc, effective.spec, changeRequest);
        }
    } else {
        updatedDoc = applyDeterministicDelta(baseDoc, effective.spec, changeRequest);
    }

    updatedDoc = normalizeFormatDoc(updatedDoc, effective.spec);
    const idPreservationReport = buildIdPreservationReport(
        beforeReqs.map((r) => r.reqId),
        updatedDoc,
        effective.spec
    );

    if (dryRun) {
        return { preview: true, resultJson: updatedDoc, idPreservationReport };
    }

    const rootId = analysis.rootId || analysis.id;
    const nextAnalysis = await createNextVersion(prisma, rootId, (nextVersion) => ({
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
    }));

    if (analysis.suiteId && typeof prisma.crossDocRequirementTrace?.updateMany === 'function') {
        await prisma.crossDocRequirementTrace.updateMany({
            where: { suiteId: analysis.suiteId, upstreamAnalysisId: analysis.id },
            data: { isSuspect: true, suspectReason: 'Upstream requirement specification evolved' }
        }).catch(() => {});
    }

    await invalidateProjectMembersCaches(analysis.projectId, userId);
    await publishRoomEvent(analysisId, {
        type: 'head_changed',
        analysisId,
        newAnalysisId: nextAnalysis.id,
        actorId: userId
    });

    return { preview: false, analysis: nextAnalysis, idPreservationReport };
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
