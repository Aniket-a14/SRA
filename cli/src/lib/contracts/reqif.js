// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
const MAX_REQIF_BYTES = 10 * 1024 * 1024;

function stripInvalidXmlChars(raw) {
    const str = String(raw ?? '');
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const c = str.codePointAt(i);
        if (c > 0xffff) i++;
        if (
            c === 0x09 || c === 0x0a || c === 0x0d ||
            (c >= 0x20 && c <= 0xd7ff) ||
            (c >= 0xe000 && c <= 0xfffd) ||
            (c >= 0x10000 && c <= 0x10ffff)
        ) {
            out += String.fromCodePoint(c);
        }
    }
    return out;
}

const xmlEscape = (value) => stripInvalidXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const safeCodePoint = (cp) => (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '');

const xmlUnescape = (value) => String(value ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&amp;/g, '&');

/**
 * Serialize normalized requirements and trace links into an OMG ReqIF 1.2 XML document.
 */
export function serializeReqIf({
    identifier = 'sra-export',
    projectTitle = 'Untitled Specification',
    formatName = 'SRS',
    requirements = [],
    relations = [],
    customAttributeKeys = []
} = {}) {
    const nowIso = new Date().toISOString();
    const attrKeys = ['ReqIF.ForeignID', 'ReqIF.ChapterName', 'ReqIF.Text', 'Rationale', 'VerificationMethod', 'FitCriterion', 'Priority', 'Source', ...customAttributeKeys.filter(Boolean)];
    const uniqueAttrKeys = [...new Set(attrKeys)];

    const attrDefsXml = uniqueAttrKeys.map((key, idx) =>
        `<ATTRIBUTE-DEFINITION-STRING IDENTIFIER="attr-${idx + 1}" LAST-CHANGE="${nowIso}" LONG-NAME="${xmlEscape(key)}">` +
        `<TYPE><DATATYPE-DEFINITION-STRING-REF>dt-string</DATATYPE-DEFINITION-STRING-REF></TYPE>` +
        `</ATTRIBUTE-DEFINITION-STRING>`
    ).join('');

    const attrDefIdByKey = new Map(uniqueAttrKeys.map((k, idx) => [k, `attr-${idx + 1}`]));

    const specObjectsXml = requirements.map((req, idx) => {
        const objId = req.reqId || `REQ-${idx + 1}`;
        const attrVals = {
            'ReqIF.ForeignID': objId,
            'ReqIF.ChapterName': req.sectionTitle || req.sectionId || '',
            'ReqIF.Text': req.description || '',
            'Rationale': req.rationale || '',
            'VerificationMethod': req.verificationMethod || '',
            'FitCriterion': req.fitCriterion || '',
            'Priority': req.priority || '',
            'Source': req.source || '',
            ...(req.customAttributes && typeof req.customAttributes === 'object' ? req.customAttributes : {})
        };
        const valuesXml = Object.entries(attrVals)
            .filter(([key, val]) => attrDefIdByKey.has(key) && val !== undefined && val !== null && String(val) !== '')
            .map(([key, val]) =>
                `<ATTRIBUTE-VALUE-STRING THE-VALUE="${xmlEscape(String(val))}">` +
                `<DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>${attrDefIdByKey.get(key)}</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION>` +
                `</ATTRIBUTE-VALUE-STRING>`
            ).join('');

        return `<SPEC-OBJECT IDENTIFIER="so-${idx + 1}" LAST-CHANGE="${nowIso}" LONG-NAME="${xmlEscape(objId)}">` +
            `<TYPE><SPEC-OBJECT-TYPE-REF>sot-requirement</SPEC-OBJECT-TYPE-REF></TYPE>` +
            `<VALUES>${valuesXml}</VALUES>` +
            `</SPEC-OBJECT>`;
    }).join('');

    const idToSpecObjId = new Map(requirements.map((r, idx) => [r.reqId || `REQ-${idx + 1}`, `so-${idx + 1}`]));

    const relationsXml = relations
        .filter((rel) => idToSpecObjId.has(rel.sourceReqId) && idToSpecObjId.has(rel.targetReqId))
        .map((rel, idx) =>
            `<SPEC-RELATION IDENTIFIER="sr-${idx + 1}" LAST-CHANGE="${nowIso}" LONG-NAME="${xmlEscape(rel.relationType || rel.coverageStatus || 'TRACES')}">` +
            `<SOURCE><SPEC-OBJECT-REF>${idToSpecObjId.get(rel.sourceReqId)}</SPEC-OBJECT-REF></SOURCE>` +
            `<TARGET><SPEC-OBJECT-REF>${idToSpecObjId.get(rel.targetReqId)}</SPEC-OBJECT-REF></TARGET>` +
            `</SPEC-RELATION>`
        ).join('');

    const specHierarchyXml = requirements.map((_, idx) =>
        `<SPEC-HIERARCHY IDENTIFIER="sh-${idx + 1}" LAST-CHANGE="${nowIso}">` +
        `<OBJECT><SPEC-OBJECT-REF>so-${idx + 1}</SPEC-OBJECT-REF></OBJECT>` +
        `</SPEC-HIERARCHY>`
    ).join('');

    return `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<REQ-IF xmlns="http://www.omg.org/spec/ReqIF/20110401/reqif.xsd">\n` +
        `  <THE-HEADER>\n` +
        `    <REQ-IF-HEADER IDENTIFIER="${xmlEscape(identifier)}">\n` +
        `      <CREATION-TIME>${nowIso}</CREATION-TIME>\n` +
        `      <REQ-IF-TOOL-ID>Smart Requirements Analyzer (SRA)</REQ-IF-TOOL-ID>\n` +
        `      <REQ-IF-VERSION>1.0</REQ-IF-VERSION>\n` +
        `      <TITLE>${xmlEscape(projectTitle)} (${xmlEscape(formatName)})</TITLE>\n` +
        `    </REQ-IF-HEADER>\n` +
        `  </THE-HEADER>\n` +
        `  <CORE-CONTENT>\n` +
        `    <REQ-IF-CONTENT>\n` +
        `      <DATATYPES><DATATYPE-DEFINITION-STRING IDENTIFIER="dt-string" LAST-CHANGE="${nowIso}" LONG-NAME="String" MAX-LENGTH="32000"/></DATATYPES>\n` +
        `      <SPEC-TYPES><SPEC-OBJECT-TYPE IDENTIFIER="sot-requirement" LAST-CHANGE="${nowIso}" LONG-NAME="Requirement"><SPEC-ATTRIBUTES>${attrDefsXml}</SPEC-ATTRIBUTES></SPEC-OBJECT-TYPE></SPEC-TYPES>\n` +
        `      <SPEC-OBJECTS>${specObjectsXml}</SPEC-OBJECTS>\n` +
        `      <SPEC-RELATIONS>${relationsXml}</SPEC-RELATIONS>\n` +
        `      <SPECIFICATIONS><SPECIFICATION IDENTIFIER="spec-main" LAST-CHANGE="${nowIso}" LONG-NAME="${xmlEscape(projectTitle)}"><CHILDREN>${specHierarchyXml}</CHILDREN></SPECIFICATION></SPECIFICATIONS>\n` +
        `    </REQ-IF-CONTENT>\n` +
        `  </CORE-CONTENT>\n` +
        `</REQ-IF>\n`;
}

/**
 * Parse OMG ReqIF XML safely (rejects DTD / DOCTYPE / ENTITY against XXE attacks).
 */
export function parseReqIf(xmlInput) {
    const xml = String(xmlInput || '');
    if (xml.length > MAX_REQIF_BYTES) {
        const err = new Error('ReqIF XML exceeds 10 MB maximum size');
        err.statusCode = 400;
        throw err;
    }
    if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) {
        const err = new Error('ReqIF XML rejected: DTD/ENTITY declarations are not permitted for security reasons');
        err.statusCode = 400;
        err.code = 'XXE_REJECTED';
        throw err;
    }

    const titleMatch = /<TITLE[^>]*>([\s\S]*?)<\/TITLE>/i.exec(xml);
    const title = titleMatch ? xmlUnescape(titleMatch[1]).trim() : 'Imported ReqIF Specification';

    // Map ATTRIBUTE-DEFINITION-* IDENTIFIER -> LONG-NAME
    const attrNameById = new Map();
    const attrDefRegex = /<ATTRIBUTE-DEFINITION-[A-Z0-9-]+\s+([^>]*?)>/gi;
    let adm;
    while ((adm = attrDefRegex.exec(xml)) !== null) {
        const attrs = adm[1];
        const id = /\bIDENTIFIER="([^"]+)"/i.exec(attrs)?.[1];
        const longName = /\bLONG-NAME="([^"]+)"/i.exec(attrs)?.[1];
        if (id && longName) attrNameById.set(id, xmlUnescape(longName));
    }

    const requirements = [];
    const byObjId = new Map();
    const specObjRegex = /<SPEC-OBJECT\s+([^>]*)>([\s\S]*?)<\/SPEC-OBJECT>/gi;
    let som;
    while ((som = specObjRegex.exec(xml)) !== null) {
        const objAttrs = som[1];
        const inner = som[2];
        const internalId = /\bIDENTIFIER="([^"]+)"/i.exec(objAttrs)?.[1] || '';
        const longName = /\bLONG-NAME="([^"]+)"/i.exec(objAttrs)?.[1];

        const values = {};
        const valRegex = /<ATTRIBUTE-VALUE-(?:STRING|INTEGER|REAL|BOOLEAN|ENUMERATION|XHTML)\s+([^>]*?)>([\s\S]*?)<\/ATTRIBUTE-VALUE-(?:STRING|INTEGER|REAL|BOOLEAN|ENUMERATION|XHTML)>/gi;
        let vm;
        while ((vm = valRegex.exec(inner)) !== null) {
            const vAttrs = vm[1];
            const vInner = vm[2];
            const theValue = /\bTHE-VALUE="([^"]*)"/i.exec(vAttrs)?.[1]
                ?? /<THE-VALUE[^>]*>([\s\S]*?)<\/THE-VALUE>/i.exec(vInner)?.[1]
                ?? '';
            const defRefMatch = /<ATTRIBUTE-DEFINITION-[A-Z0-9-]+-REF[^>]*>([^<]+)<\/ATTRIBUTE-DEFINITION-[A-Z0-9-]+-REF>/i.exec(vInner);
            const attrKey = (defRefMatch && attrNameById.get(defRefMatch[1].trim())) || defRefMatch?.[1]?.trim() || 'text';
            values[attrKey] = xmlUnescape(theValue).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        }

        const foreignId = values['ReqIF.ForeignID'] || (longName ? xmlUnescape(longName) : '') || internalId;
        const description = values['ReqIF.Text'] || values.Description || values.text || '';
        if (!description && !foreignId) continue;

        const record = {
            internalId,
            reqId: foreignId || `REQ-${requirements.length + 1}`,
            sectionTitle: values['ReqIF.ChapterName'] || 'Requirements',
            description,
            rationale: values.Rationale || '',
            verificationMethod: values.VerificationMethod || '',
            fitCriterion: values.FitCriterion || '',
            priority: values.Priority || '',
            source: values.Source || '',
            attributes: values
        };
        requirements.push(record);
        if (internalId) byObjId.set(internalId, record.reqId);
    }

    const relations = [];
    const relRegex = /<SPEC-RELATION\s+([^>]*)>([\s\S]*?)<\/SPEC-RELATION>/gi;
    let srm;
    while ((srm = relRegex.exec(xml)) !== null) {
        const relAttrs = srm[1];
        const inner = srm[2];
        const label = /\bLONG-NAME="([^"]+)"/i.exec(relAttrs)?.[1] || 'TRACES';
        const srcInternal = /<SOURCE>[\s\S]*?<SPEC-OBJECT-REF[^>]*>([^<]+)<\/SPEC-OBJECT-REF>[\s\S]*?<\/SOURCE>/i.exec(inner)?.[1]?.trim();
        const dstInternal = /<TARGET>[\s\S]*?<SPEC-OBJECT-REF[^>]*>([^<]+)<\/SPEC-OBJECT-REF>[\s\S]*?<\/TARGET>/i.exec(inner)?.[1]?.trim();
        if (srcInternal && dstInternal) {
            relations.push({
                sourceReqId: byObjId.get(srcInternal) || srcInternal,
                targetReqId: byObjId.get(dstInternal) || dstInternal,
                relationType: xmlUnescape(label)
            });
        }
    }

    return { title, requirements, relations };
}
