import mammoth from 'mammoth';
import { ingestBriefArtifact } from './ingestService.js';
import { createTemplate } from './templateService.js';
import { assertOrgCapability, assertTeamAccess } from '../utils/ownership.js';
import { DOCUMENT_CATEGORIES, validateFormatSpecV2 } from '../formats/index.js';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

function slugify(value) {
    return String(value || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'custom-template';
}

function toCamelKey(raw, fallback) {
    // Headers come from uploaded files; bounding them keeps this regex cheap.
    const cleaned = String(raw || '')
        .slice(0, 200)
        .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
        .replace(/[^a-zA-Z0-9_]/g, '');
    if (!cleaned) return fallback;
    return cleaned[0].toLowerCase() + cleaned.slice(1);
}

function inferColumnType(header, sampleValues = []) {
    const low = String(header || '').toLowerCase();
    const nonEmpty = sampleValues.map((v) => String(v ?? '').trim()).filter(Boolean);
    const unique = [...new Set(nonEmpty)];
    if (/status|priority|result|severity|criticality|method|gamp/i.test(low) && unique.length >= 2 && unique.length <= 8) {
        return { type: 'enum', enumValues: unique };
    }
    if (/^(pass|fail|yes|no|true|false)$/i.test(unique[0] || '') && unique.length <= 3) {
        return { type: 'boolean' };
    }
    if (/req.*id|trace|source.*id|target.*id/i.test(low)) {
        return { type: 'req-ref' };
    }
    if (/date|timestamp/i.test(low)) {
        return { type: 'date' };
    }
    return { type: 'text' };
}

function sectionsFromSpreadsheetSheets(sheets) {
    const visible = (sheets || []).filter((s) => !s.hidden && Array.isArray(s.headers) && s.headers.length > 0);
    const sections = [];
    let num = 1;

    for (const sheet of visible) {
        if (/document control|cover|metadata/i.test(sheet.name)) {
            sections.push({
                id: toCamelKey(sheet.name, `overview_${num}`),
                number: String(num++),
                title: sheet.name,
                kind: 'group',
                fields: (sheet.records || []).slice(0, 8).map((r, fIdx) => {
                    const label = String(r.Field || r.field || r.Key || r[sheet.headers[0]] || `Field ${fIdx + 1}`).trim();
                    return { id: toCamelKey(label, `field_${fIdx + 1}`), label, kind: 'prose' };
                }).filter((f, i, arr) => arr.findIndex((x) => x.id === f.id) === i)
            });
            continue;
        }
        if (/traceability|rtm/i.test(sheet.name)) {
            sections.push({
                id: toCamelKey(sheet.name, `traceMatrix_${num}`),
                number: String(num++),
                title: sheet.name,
                kind: 'traceability-matrix'
            });
            continue;
        }
        const columns = sheet.headers.map((header, cIdx) => {
            const samples = (sheet.records || []).slice(0, 25).map((r) => r[header]);
            const inferred = inferColumnType(header, samples);
            return {
                id: toCamelKey(header, `col_${cIdx + 1}`),
                label: String(header).trim() || `Column ${cIdx + 1}`,
                type: inferred.type,
                ...(inferred.enumValues ? { enumValues: inferred.enumValues } : {}),
                ...(cIdx === 0 ? { required: true } : {})
            };
        });
        sections.push({
            id: toCamelKey(sheet.name, `section_${num}`),
            number: String(num++),
            title: sheet.name,
            kind: 'table',
            columns
        });
    }

    if (sections.length === 0) {
        sections.push(
            { id: 'overview', number: '1', title: 'Document Overview', kind: 'prose' },
            { id: 'requirements', number: '2', title: 'Requirements', kind: 'requirement-group', requirementModel: 'iso-29148' }
        );
    }
    return sections;
}

// "2.", "2.1", "2)" and "2" are section numbers; in "21 CFR Part 11" the number belongs to the title.
function stripSectionNumber(title) {
    return title.replace(/^(\d{1,2}(?:\.\d{1,2})*)([.)]?)\s+/, (all, number, mark) =>
        (mark || number.includes('.') || Number(number) <= 20 ? '' : all)).trim();
}

// Mammoth escapes literal "<" in text as "&lt;", so a raw "<" always opens a tag. One pass over the
// characters drops every tag and cannot leave a half-built one like "<scr<b>ipt>" behind.
export function stripTags(html) {
    let out = '';
    let inTag = false;
    for (const ch of String(html)) {
        if (ch === '<') inTag = true;
        else if (ch === '>' && inTag) inTag = false;
        else if (!inTag) out += ch;
    }
    return out;
}

// Plain-text extraction drops Word's heading styles, so read them from the HTML view.
// Only for archives ingestBriefArtifact has already accepted.
async function headingsFromDocx(buffer) {
    const { value } = await mammoth.convertToHtml(
        { buffer },
        { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }
    );
    return [...value.matchAll(/<h[1-3]>(.*?)<\/h[1-3]>/g)]
        .map(([, inner]) => stripTags(inner)
            .replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ENTITIES[entity]));
}

function headingsFromText(text) {
    const lines = String(text || '').split(/\r?\n/).map((line) => line.trim());
    const marked = lines
        .map((line) => /^(?:#{1,3}|={1,3})\s+(.+)$/.exec(line)?.[1] ?? /^\\section\{([^}]+)\}/.exec(line)?.[1])
        .filter(Boolean);
    if (marked.length) return marked;
    // No markup: take numbered lines, but not ones that read as a sentence.
    return lines.filter((line) => /^\d{1,2}(?:\.\d{1,2})*[.)]?\s+[A-Z]/.test(line)
        && !/[.;,]$/.test(line)
        && stripSectionNumber(line) !== line);
}

function sectionsFromHeadings(headings) {
    const sections = [];
    let num = 1;
    const seen = new Set();

    for (const raw of headings) {
        const heading = stripSectionNumber(String(raw).trim());
        if (!heading || heading.length > 90) continue;
        const id = toCamelKey(heading, `sec_${num}`);
        if (seen.has(id)) continue;
        seen.add(id);

        let kind = 'prose';
        if (/requirement|functional|user need|specification/i.test(heading)) kind = 'requirement-group';
        else if (/glossary|terminology|acronym/i.test(heading)) kind = 'glossary';
        else if (/traceability|rtm|matrix/i.test(heading)) kind = 'traceability-matrix';
        else if (/appendix|diagram|architecture|model/i.test(heading)) kind = 'diagrams';
        else if (/issue|risk|assumption|constraint/i.test(heading)) kind = 'list';

        sections.push({
            id,
            number: String(num++),
            title: heading,
            kind,
            ...(kind === 'requirement-group' ? { requirementModel: 'iso-29148' } : {}),
            ...(kind === 'diagrams' ? { appendix: true } : {})
        });
    }

    if (sections.length === 0) {
        return [
            { id: 'overview', number: '1', title: 'Overview', kind: 'prose' },
            { id: 'requirements', number: '2', title: 'Requirements', kind: 'requirement-group', requirementModel: 'iso-29148' }
        ];
    }
    return sections;
}

export async function compileUploadedTemplate({
    userId,
    filename,
    mimeType = null,
    base64Data = null,
    textData = null,
    name = null,
    category = 'CUSTOM',
    scope = 'ORGANIZATION',
    organizationId = null,
    teamId = null,
    idPrefix = null,
    save = false
}) {
    if (organizationId) {
        await assertOrgCapability(organizationId, userId, 'canManageTemplates');
    } else if (teamId) {
        await assertTeamAccess(teamId, userId, 'EDITOR');
    }

    const ingested = await ingestBriefArtifact({
        userId,
        filename,
        mimeType,
        base64Data,
        textData
    });

    const resolvedName = (name && String(name).trim())
        || String(filename || 'Company Standard').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    const resolvedCategory = DOCUMENT_CATEGORIES.includes(category) ? category : 'CUSTOM';
    const slug = slugify(resolvedName);

    let sections;
    const sd = ingested.structuredData;
    if (sd?.kind === 'xlsx') {
        sections = sectionsFromSpreadsheetSheets(sd.sheets);
    } else if (sd?.kind === 'csv' || sd?.kind === 'tsv') {
        sections = sectionsFromSpreadsheetSheets([{
            name: resolvedName,
            hidden: false,
            headers: sd.headers || [],
            records: sd.records || []
        }]);
    } else if (sd?.kind === 'reqif') {
        sections = [
            { id: 'overview', number: '1', title: 'Overview', kind: 'prose' },
            { id: 'requirements', number: '2', title: 'Requirements', kind: 'requirement-group', requirementModel: 'iso-29148' },
            { id: 'traceability', number: '3', title: 'Traceability Links', kind: 'traceability-matrix' }
        ];
    } else {
        const styled = ingested.mimeType === DOCX_MIME
            ? await headingsFromDocx(Buffer.from(String(base64Data || ''), 'base64'))
            : [];
        sections = sectionsFromHeadings(styled.length ? styled : headingsFromText(ingested.extractedText));
    }

    // Ensure at least one requirement-carrying section if all detected sections were prose/group
    if (!sections.some((s) => ['feature-list', 'requirement-group', 'table', 'user-stories'].includes(s.kind))) {
        sections.push({
            id: 'requirements',
            number: String(sections.length + 1),
            title: 'Detailed Requirements',
            kind: 'requirement-group',
            requirementModel: 'iso-29148'
        });
    }

    const prefix = idPrefix
        ? String(idPrefix).trim().toUpperCase().slice(0, 16)
        : (resolvedCategory !== 'CUSTOM' ? resolvedCategory : 'REQ');

    const candidateRaw = {
        id: slug,
        name: resolvedName,
        description: `Compiled from uploaded company template "${filename}"`,
        category: resolvedCategory,
        idPrefix: prefix,
        tier: sections.length >= 4 ? 'detailed' : 'light',
        requirementModel: 'iso-29148',
        sections
    };

    const validated = validateFormatSpecV2(candidateRaw);
    if (!validated.valid) {
        const err = new Error(`Compiled template failed FormatSpecV2 validation: ${validated.errors.join('; ')}`);
        err.statusCode = 400;
        throw err;
    }

    const templateCandidate = {
        name: resolvedName,
        slug,
        description: candidateRaw.description,
        category: resolvedCategory,
        scope,
        organizationId,
        teamId,
        formatSpecJson: validated.normalizedSpec,
        exportProfileJson: {
            sourceFilename: filename,
            sourceSha256: ingested.sha256,
            includeDocumentControlSheet: true,
            defaultIdPrefix: prefix
        }
    };

    if (save) {
        const saved = await createTemplate(userId, templateCandidate);
        return {
            saved: true,
            template: saved,
            warnings: ingested.warnings || []
        };
    }

    return {
        saved: false,
        templateCandidate,
        warnings: ingested.warnings || []
    };
}
