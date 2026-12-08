import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
    parseDelimitedTable,
    serializeDelimitedTable,
    sanitizeSpreadsheetCell,
    normalizeImportedCell
} from '../src/spreadsheet.js';
import { buildXlsxWorkbook, parseXlsxWorkbook } from '../src/xlsx.js';
import { serializeReqIf, parseReqIf } from '../src/reqif.js';

describe('@sra/contracts spreadsheet, xlsx & reqif codecs', () => {
    it('round-trips CSV/TSV with quoted newlines, commas, and neutralizes formula injection', () => {
        assert.equal(sanitizeSpreadsheetCell('=CMD("calc")'), '\'=CMD("calc")');
        assert.equal(sanitizeSpreadsheetCell('+1+1'), '\'+1+1');
        assert.equal(sanitizeSpreadsheetCell('@SUM(A1)'), '\'@SUM(A1)');
        assert.equal(normalizeImportedCell('\'=CMD("calc")'), '=CMD("calc")');

        const csv = serializeDelimitedTable(
            ['ID', 'Description', 'Priority'],
            [
                ['REQ-1', 'Line 1,\n"quoted" detail', 'High'],
                ['REQ-2', '=HYPERLINK("http://evil.example")', 'Medium']
            ]
        );
        assert.match(csv, /^\uFEFF?ID,Description,Priority/);
        assert.match(csv, /"'=HYPERLINK/);

        const parsed = parseDelimitedTable(csv);
        assert.deepEqual(parsed.headers, ['ID', 'Description', 'Priority']);
        assert.equal(parsed.records.length, 2);
        assert.equal(parsed.records[0].Description, 'Line 1,\n"quoted" detail');
        assert.equal(parsed.records[1].Description, '=HYPERLINK("http://evil.example")');
    });

    it('builds and parses multi-sheet OpenXML .xlsx workbooks losslessly and escapes formulas', async () => {
        const bytes = buildXlsxWorkbook([
            {
                name: 'Document Control',
                columns: [
                    { key: 'field', header: 'Field', width: 22 },
                    { key: 'value', header: 'Value', width: 50 }
                ],
                rows: [
                    { field: 'Title', value: 'Bioreactor Controller SRS' },
                    { field: 'Format', value: 'urs' }
                ]
            },
            {
                name: 'Requirements',
                columns: [
                    { key: 'id', header: 'Requirement ID', width: 16 },
                    { key: 'description', header: 'Description', width: 45 },
                    { key: 'priority', header: 'Priority', width: 14, enumValues: ['High', 'Medium', 'Low'] }
                ],
                rows: [
                    { id: 'URS-1', description: '=SUM(1,2) telemetry threshold', priority: 'High' },
                    { id: 'URS-2', description: 'Supports & <xml> "quotes" and\nnewlines', priority: 'Low' }
                ]
            },
            {
                name: '_sra_meta',
                hidden: true,
                columns: [{ key: 'metaJson', header: 'metaJson', width: 80 }],
                rows: [{ metaJson: JSON.stringify({ formatId: 'urs', version: 2 }) }]
            }
        ]);

        const decoded = await parseXlsxWorkbook(bytes, {
            inflateRaw: (payload) => zlib.inflateRawSync(payload)
        });
        assert.equal(decoded.sheets.length, 3);
        assert.equal(decoded.sheets[1].name, 'Requirements');
        assert.equal(decoded.sheets[2].hidden, true);
        assert.deepEqual(decoded.sheets[1].records, [
            { 'Requirement ID': 'URS-1', Description: '=SUM(1,2) telemetry threshold', Priority: 'High' },
            { 'Requirement ID': 'URS-2', Description: 'Supports & <xml> "quotes" and\nnewlines', Priority: 'Low' }
        ]);
        assert.equal(JSON.parse(decoded.sheets[2].records[0].metaJson).formatId, 'urs');
    });

    it('rejects malformed or ZIP-header-less xlsx inputs', async () => {
        await assert.rejects(
            () => parseXlsxWorkbook(new Uint8Array([0x25, 0x50, 0x44, 0x46])),
            (err) => err.statusCode === 400 && /PK/.test(err.message)
        );
    });

    it('round-trips ReqIF 1.2 XML and blocks XXE DOCTYPE/ENTITY payloads', () => {
        const xml = serializeReqIf({
            projectTitle: 'Cryo Storage URS',
            formatName: 'GxP URS',
            requirements: [
                {
                    reqId: 'URS-1',
                    sectionTitle: 'User Needs',
                    description: 'Maintain -80C +/- 2C temperature.',
                    verificationMethod: 'Test',
                    priority: 'Critical',
                    customAttributes: { GampCat: 'Cat 4' }
                },
                {
                    reqId: 'FRS-1',
                    sectionTitle: 'Alarm Logic',
                    description: 'Trigger buzzer within 5s.'
                }
            ],
            relations: [
                { sourceReqId: 'URS-1', targetReqId: 'FRS-1', relationType: 'DERIVES' }
            ],
            customAttributeKeys: ['GampCat']
        });

        const parsed = parseReqIf(xml);
        assert.equal(parsed.requirements.length, 2);
        assert.equal(parsed.requirements[0].reqId, 'URS-1');
        assert.equal(parsed.requirements[0].description, 'Maintain -80C +/- 2C temperature.');
        assert.equal(parsed.requirements[0].attributes.GampCat, 'Cat 4');
        assert.deepEqual(parsed.relations, [
            { sourceReqId: 'URS-1', targetReqId: 'FRS-1', relationType: 'DERIVES' }
        ]);

        assert.throws(
            () => parseReqIf('<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><REQ-IF/>'),
            (err) => err.code === 'XXE_REJECTED' && err.statusCode === 400
        );
    });
});
