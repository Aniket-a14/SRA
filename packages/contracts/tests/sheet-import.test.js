import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_BUILTIN_FORMAT_SPECS } from '../src/formats.js';
import { extractCanonicalRequirements } from '../src/requirements.js';
import { buildRequirementSheet, buildSpecSheets, mergeSheetRecords } from '../src/sheet.js';

const iso = ALL_BUILTIN_FORMAT_SPECS.urs;
const ieee = ALL_BUILTIN_FORMAT_SPECS.ieee830;
const tableOnly = {
    id: 'checks', name: 'Checks',
    sections: [{ id: 'steps', number: '1', title: 'Steps', kind: 'table', columns: [{ id: 'step', label: 'Step' }, { id: 'expected', label: 'Expected' }] }]
};
const requirementDoc = (spec, items) => {
    const section = spec.sections.find((s) => s.kind === 'requirement-group');
    return { doc: { [section.id]: items }, section };
};

test('a new row repeating another requirement\'s words under a new ID is added, not swallowed', () => {
    const { doc, section } = requirementDoc(iso, [{ id: 'REQ-1', description: 'The system shall log in users.' }]);
    const merged = mergeSheetRecords(doc, iso, { rows: [{ 'Requirement ID': 'REQ-2', Description: 'The system shall log in users.' }] });
    assert.equal(merged.added.length, 1);
    assert.deepEqual(merged.doc[section.id].map((r) => r.id), ['REQ-1', 'REQ-2']);
});

test('a row without an ID still matches on its words, so re-merging adds nothing', () => {
    const { doc } = requirementDoc(iso, [{ id: 'REQ-1', description: 'The system shall log in users.' }]);
    const merged = mergeSheetRecords(doc, iso, { rows: [{ Description: 'The system shall log in users.' }] });
    assert.equal(merged.added.length + merged.modified.length, 0);
});

test('import mode keeps every row, including repeated IDs and repeated text', () => {
    const rows = [
        { 'Requirement ID': 'REQ-1', Description: 'Same words.' },
        { 'Requirement ID': 'REQ-1', Description: 'Same words.' },
        { 'Requirement ID': 'REQ-2', Description: 'Same words.' }
    ];
    const built = mergeSheetRecords({}, iso, { rows, append: true });
    assert.equal(extractCanonicalRequirements(built.doc, iso).length, 3);
});

test('import mode keeps table rows that share a first column', () => {
    const rows = [{ Step: '1', Expected: 'a' }, { Step: '1', Expected: 'b' }, { Step: '1', Expected: 'b' }];
    const built = mergeSheetRecords({}, tableOnly, { rows, append: true });
    assert.deepEqual(built.doc.steps.map((r) => r.expected), ['a', 'b', 'b']);
});

test('import mode reads common third-party headers; merge mode does not', () => {
    const rows = [{ ID: 'REQ-7', Title: 'Export to PDF', Criticality: 'High' }];
    const built = mergeSheetRecords({}, iso, { rows, append: true });
    const [req] = extractCanonicalRequirements(built.doc, iso);
    assert.equal(req.text, 'Export to PDF');
    assert.equal(req.priority, 'High');

    const { doc } = requirementDoc(iso, [{ id: 'REQ-7', description: 'Original' }]);
    const merged = mergeSheetRecords(doc, iso, { rows });
    assert.equal(merged.modified.filter((m) => m.field === 'description').length, 0);
});

test('an unknown section label becomes the feature group name', () => {
    const features = ieee.sections.find((s) => s.kind === 'feature-list');
    const built = mergeSheetRecords({}, ieee, {
        rows: [
            { 'Requirement ID': 'REQ-1', Description: 'Sign in', Feature: 'Authentication' },
            { 'Requirement ID': 'REQ-2', Description: 'Pay', Feature: 'Billing' }
        ],
        append: true
    });
    assert.deepEqual(built.doc[features.id].map((f) => f.name), ['Authentication', 'Billing']);
});

test('importing an export of every built-in format reproduces its sheets', () => {
    for (const spec of Object.values(ALL_BUILTIN_FORMAT_SPECS)) {
        const source = {};
        for (const section of spec.sections) {
            if (section.kind === 'requirement-group') {
                source[section.id] = [{ id: `${spec.id.slice(0, 3).toUpperCase()}-1`, description: `${section.title} statement` }];
            } else if (section.kind === 'table') {
                source[section.id] = [Object.fromEntries((section.columns || []).map((c) => [c.id, c.enumValues?.[0] || `${c.id}-1`]))];
            }
        }
        const [requirements, ...tabs] = buildSpecSheets(source, spec);
        const toRecords = (sheet) => sheet.rows.map((row) => Object.fromEntries(sheet.columns.map((c) => [c.header, row[c.key] ?? ''])));
        const records = toRecords(requirements);
        const tables = tabs.map((sheet) => ({ name: sheet.name.slice(0, 31), records: toRecords(sheet) }));
        if (records.length === 0 && tables.length === 0) continue;

        const built = mergeSheetRecords({}, spec, { rows: records, tables, append: true });
        assert.deepEqual(
            buildRequirementSheet(built.doc, spec).rows.map((r) => r.reqId),
            buildRequirementSheet(source, spec).rows.map((r) => r.reqId),
            spec.id
        );
    }
});

test('a table column called Description survives a ReqIF round trip, even when empty', async () => {
    const { serializeReqIf, parseReqIf } = await import('../src/reqif.js');
    const { buildReqIfPayload, reqIfToRecords } = await import('../src/sheet.js');
    const spec = {
        id: 'log', name: 'Log',
        sections: [{ id: 'items', number: '1', title: 'Items', kind: 'table', columns: [{ id: 'key', label: 'Key' }, { id: 'description', label: 'Description' }, { id: 'owner', label: 'Owner' }] }]
    };
    const doc = { items: [{ key: 'A', description: '', owner: 'qa' }, { key: 'B', description: 'two', owner: '' }] };
    const parsed = parseReqIf(serializeReqIf(buildReqIfPayload(doc, spec)));
    const merged = mergeSheetRecords(doc, spec, { rows: reqIfToRecords(parsed) });
    assert.deepEqual(merged.doc, doc);
    assert.equal(merged.added.length + merged.modified.length, 0);
});

test('table tabs whose long titles collide at 31 characters still merge back', async () => {
    const { buildXlsxWorkbook, parseXlsxWorkbook } = await import('../src/xlsx.js');
    const { inflateRawSync } = await import('node:zlib');
    const columns = [{ id: 'key', label: 'Key' }, { id: 'value', label: 'Value' }];
    const spec = {
        id: 'long', name: 'Long',
        sections: [
            { id: 'a', number: '1', title: 'Installation Verification Results Site A', kind: 'table', columns },
            { id: 'b', number: '2', title: 'Installation Verification Results Site B', kind: 'table', columns }
        ]
    };
    const doc = { a: [{ key: 'A-1', value: 'one' }], b: [{ key: 'B-1', value: 'two' }] };
    const edited = { ...doc, b: [{ key: 'B-1', value: 'changed' }] };
    const { sheets } = await parseXlsxWorkbook(buildXlsxWorkbook(buildSpecSheets(edited, spec)), { inflateRaw: (p) => inflateRawSync(p) });
    const [requirements, ...tables] = sheets;
    const merged = mergeSheetRecords(doc, spec, { rows: requirements.records, tables });
    assert.deepEqual(merged.doc, edited);
});
