/**
 * Round-trip corpus for the spreadsheet contract: every built-in format, every transport.
 * This is the eval for the "export, edit, merge corrupts data" class of bug: it measures
 * the whole path, not one function, so a drift in either direction shows up here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_BUILTIN_FORMAT_SPECS } from '../src/formats.js';
import { buildReqIfPayload, buildRequirementSheet, buildSpecSheets, mergeSheetRecords, reqIfToRecords } from '../src/sheet.js';
import { parseDelimitedTable, serializeDelimitedTable } from '../src/spreadsheet.js';
import { buildXlsxWorkbook, parseXlsxWorkbook } from '../src/xlsx.js';
import { parseReqIf, serializeReqIf } from '../src/reqif.js';
import { extractCanonicalRequirements } from '../src/requirements.js';

const NASTY = ['latency < 200 ms and > 50 ms', 'say "yes", then\nstop', '- leading dash', '=SUM(A1) is not a formula', 'mount a 12" bracket'];

/** A populated document for any spec, deliberately mixing strings and objects. */
function sampleDoc(spec) {
    let n = 0;
    const phrase = (label) => `${label} ${NASTY[n % NASTY.length]} (${n++})`;
    const objects = (label) => [
        { id: `${label}-OBJ-1`, description: phrase('The system shall handle'), rationale: 'because', priority: 'High', verificationMethod: 'Test' },
        { description: phrase('The system shall also') }
    ];
    const doc = { formatId: spec.id, projectTitle: 'Round Trip' };
    for (const section of spec.sections) {
        if (section.kind === 'feature-list') {
            const items = spec.legacyPipeline
                ? [phrase('The system shall'), `FR-7: ${phrase('The system shall')}`]
                : objects('FEAT');
            doc[section.id] = [{ name: 'Login', description: 'Login', priority: 'Medium', stimulusResponseSequences: [], functionalRequirements: items }];
        } else if (section.kind === 'requirement-group' || section.kind === 'shell-list') {
            doc[section.id] = objects('REQ');
        } else if (section.kind === 'user-stories') {
            doc[section.id] = [{ role: 'admin', action: 'to export', benefit: 'audits pass', acceptanceCriteria: ['it works'] }];
        } else if (section.kind === 'list') {
            doc[section.id] = [phrase('Constraint'), phrase('Constraint')];
        } else if (section.kind === 'group') {
            doc[section.id] = Object.fromEntries((section.fields || []).map((f) => [
                f.id,
                f.kind === 'prose' ? 'prose' : f.kind === 'shell-list' ? objects('NFR') : [phrase('Item')]
            ]));
        } else if (section.kind === 'table') {
            doc[section.id] = [1, 2].map((r) => Object.fromEntries(section.columns.map((c, i) => [
                c.id,
                i === 0 ? `ROW-${r}` : c.enumValues?.[0] ?? phrase(c.id)
            ])));
        } else if (section.kind === 'traceability-matrix') {
            doc[section.id] = [{ sourceReqId: 'URS-1', targetReqId: 'FRS-1', verificationId: 'TC-1', coverageStatus: 'Pending', notes: phrase('note') }];
        }
    }
    return doc;
}

const transports = {
    async csv(doc, spec, mutate = (r) => r) {
        const { columns, rows } = buildRequirementSheet(doc, spec);
        const text = serializeDelimitedTable(columns.map((c) => c.header), mutate(rows).map((r) => columns.map((c) => r[c.key] ?? '')));
        return { rows: parseDelimitedTable(text).records };
    },
    async xlsx(doc, spec) {
        const { sheets } = await parseXlsxWorkbook(buildXlsxWorkbook(buildSpecSheets(doc, spec)));
        const requirements = sheets.find((s) => s.name === 'Requirements');
        return { rows: requirements.records, tables: sheets.filter((s) => s !== requirements) };
    },
    async reqif(doc, spec) {
        return { rows: reqIfToRecords(parseReqIf(serializeReqIf(buildReqIfPayload(doc, spec)))) };
    }
};

for (const spec of Object.values(ALL_BUILTIN_FORMAT_SPECS)) {
    for (const [name, transport] of Object.entries(transports)) {
        test(`${spec.id} via ${name}: an unchanged export merges back as a no-op`, async () => {
            const doc = sampleDoc(spec);
            const snapshot = structuredClone(doc);
            const input = await transport(doc, spec);
            assert.ok(input.rows.length + (input.tables || []).reduce((n, t) => n + t.records.length, 0) > 0, 'export is not empty');
            const result = mergeSheetRecords(doc, spec, input);
            assert.deepEqual(result.added, []);
            assert.deepEqual(result.modified, []);
            assert.deepEqual(result.unapplied, []);
            assert.deepEqual(result.doc, snapshot);
            assert.deepEqual(doc, snapshot, 'input is not mutated');
        });
    }

    test(`${spec.id}: edits apply once, and re-merging the same file changes nothing`, async () => {
        const doc = sampleDoc(spec);
        const requirementCount = extractCanonicalRequirements(doc, spec).length;
        const tableTitles = new Set(spec.sections.filter((s) => s.kind === 'table' || s.kind === 'traceability-matrix').map((s) => s.title));
        let edited = 0;
        const input = await transports.csv(doc, spec, (rows) => rows.map((r) => {
            if (tableTitles.has(r.section) || !r.description || /^As an? /.test(r.description)) return r;
            edited += 1;
            return { ...r, description: `${r.description} EDITED` };
        }));
        const first = mergeSheetRecords(doc, spec, input);
        assert.deepEqual(first.added, [], 'an edit is never an insert');
        assert.equal(first.modified.length, edited, 'every edit is applied, exactly once');
        assert.equal(extractCanonicalRequirements(first.doc, spec).filter((r) => r.text.endsWith('EDITED')).length, edited);
        assert.equal(extractCanonicalRequirements(first.doc, spec).length, requirementCount);

        const second = mergeSheetRecords(first.doc, spec, input);
        assert.deepEqual(second.added, []);
        assert.deepEqual(second.modified, []);
        assert.deepEqual(second.doc, first.doc);
    });
}

test('table cells merge into their own row (IQ pass/fail)', async () => {
    const spec = ALL_BUILTIN_FORMAT_SPECS.iq;
    const doc = sampleDoc(spec);
    const input = await transports.xlsx(doc, spec);
    const scripts = input.tables.find((t) => t.name.startsWith('Installation Verification'));
    scripts.records[1]['Pass / Fail'] = 'Fail';
    scripts.records[1]['Test ID'] = 'ROW-2-renamed';
    const result = mergeSheetRecords(doc, spec, input);
    assert.deepEqual(result.modified.map((m) => [m.reqId, m.field]).sort(), [['ROW-2', 'passFail'], ['ROW-2', 'testId']]);
    assert.equal(result.doc.testScripts[1].passFail, 'Fail');
    assert.equal(result.doc.testScripts[0].passFail, doc.testScripts[0].passFail);
    assert.equal(result.doc.testScripts.length, 2);
});

test('a new row is added once, even when its ID cannot be stored', () => {
    const spec = ALL_BUILTIN_FORMAT_SPECS.ieee830;
    const doc = sampleDoc(spec);
    const rows = [{ 'Requirement ID': 'my new one', Description: 'The system shall log out idle users', 'Section / Feature': 'System Features / Login' }];
    const first = mergeSheetRecords(doc, spec, { rows });
    assert.equal(first.added.length, 1);
    assert.equal(mergeSheetRecords(first.doc, spec, { rows }).added.length, 0);
});

test('values that cannot be stored are reported, not dropped', () => {
    const spec = ALL_BUILTIN_FORMAT_SPECS.ieee830;
    const doc = sampleDoc(spec);
    const target = extractCanonicalRequirements(doc, spec)[0];
    const result = mergeSheetRecords(doc, spec, { rows: [{ 'Requirement ID': target.reqId, Rationale: 'new rationale' }] });
    assert.equal(result.unapplied.length, 1);
    assert.equal(result.unapplied[0].field, 'rationale');
});

test('ReqIF verification method and fit criterion merge back', () => {
    const spec = ALL_BUILTIN_FORMAT_SPECS.urs;
    const doc = sampleDoc(spec);
    const payload = buildReqIfPayload(doc, spec);
    payload.requirements[0].verificationMethod = 'Inspection';
    payload.requirements[0].fitCriterion = 'zero defects';
    const result = mergeSheetRecords(doc, spec, { rows: reqIfToRecords(parseReqIf(serializeReqIf(payload))) });
    assert.equal(result.doc.userNeeds[0].verificationMethod, 'Inspection');
    assert.equal(result.doc.userNeeds[0].fitCriterion, 'zero defects');
});

test('the CLI header "Requirement Statement" is understood', () => {
    const spec = ALL_BUILTIN_FORMAT_SPECS.urs;
    const doc = sampleDoc(spec);
    const result = mergeSheetRecords(doc, spec, { rows: [{ 'Requirement ID': 'REQ-OBJ-1', 'Requirement Statement': 'Changed' }] });
    assert.equal(result.doc.userNeeds[0].description, 'Changed');
});

test('a file with no recognisable column is rejected', () => {
    const spec = ALL_BUILTIN_FORMAT_SPECS.urs;
    assert.throws(
        () => mergeSheetRecords(sampleDoc(spec), spec, { rows: [{ Foo: 'x', Bar: 'y' }] }),
        (err) => err.statusCode === 400
    );
});
