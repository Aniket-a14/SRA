// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
import { firstElement, scanElements, scanOpenTags, stripMarkup, xmlEscape, xmlEscapeAttribute, xmlUnescape } from './xml.js';

const MAX_REQIF_BYTES = 10 * 1024 * 1024;

const LINE_BREAK_TAG = /^(?:(?:[A-Za-z0-9]+:)?br\s*\/?|\/(?:[A-Za-z0-9]+:)?(?:p|div|li|tr|h[1-6])\s*)$/i;

/** XHTML content to plain text: block ends become newlines, markup goes, THEN entities decode. */
function xhtmlToText(markup) {
    const flowed = stripMarkup(
        String(markup).replace(/[ \t\r\n]+/g, ' '),
        (tag) => (LINE_BREAK_TAG.test(tag) ? '\n' : '')
    );
    return xmlUnescape(flowed).split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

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
                `<ATTRIBUTE-VALUE-STRING THE-VALUE="${xmlEscapeAttribute(String(val))}">` +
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

    const titleElement = firstElement(xml, 'TITLE');
    const title = titleElement ? xmlUnescape(titleElement.inner).trim() : 'Imported ReqIF Specification';

    const attribute = (attrs, name) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'i').exec(attrs)?.[1];

    // Map ATTRIBUTE-DEFINITION-* IDENTIFIER -> LONG-NAME
    const attrNameById = new Map();
    for (const tag of scanOpenTags(xml, 'ATTRIBUTE-DEFINITION-[A-Z0-9-]+')) {
        const id = attribute(tag.attrs, 'IDENTIFIER');
        const longName = attribute(tag.attrs, 'LONG-NAME');
        if (id && longName) attrNameById.set(id, xmlUnescape(longName));
    }

    const requirements = [];
    const byObjId = new Map();
    for (const object of scanElements(xml, 'SPEC-OBJECT')) {
        const internalId = attribute(object.attrs, 'IDENTIFIER') || '';
        const longName = attribute(object.attrs, 'LONG-NAME');

        const values = {};
        const valuePattern = 'ATTRIBUTE-VALUE-(?:STRING|INTEGER|REAL|BOOLEAN|ENUMERATION|XHTML)';
        for (const value of scanElements(object.inner, valuePattern)) {
            const fromAttribute = attribute(value.attrs, 'THE-VALUE');
            let text;
            if (fromAttribute !== undefined) {
                // Attribute values cannot hold markup, so every "<" here is the author's own text.
                text = xmlUnescape(fromAttribute);
            } else {
                const inner = firstElement(value.inner, 'THE-VALUE')?.inner ?? '';
                text = /XHTML$/i.test(value.name) ? xhtmlToText(inner) : xmlUnescape(inner);
            }
            const ref = firstElement(value.inner, 'ATTRIBUTE-DEFINITION-[A-Z0-9-]+-REF')?.inner.trim();
            const attrKey = (ref && attrNameById.get(ref)) || ref || 'text';
            values[attrKey] = text.trim();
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
    const endpoint = (inner, side) => {
        const element = firstElement(inner, side);
        return element ? firstElement(element.inner, 'SPEC-OBJECT-REF')?.inner.trim() : undefined;
    };
    for (const relation of scanElements(xml, 'SPEC-RELATION')) {
        const label = attribute(relation.attrs, 'LONG-NAME') || 'TRACES';
        const srcInternal = endpoint(relation.inner, 'SOURCE');
        const dstInternal = endpoint(relation.inner, 'TARGET');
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
