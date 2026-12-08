import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildXlsxWorkbook, parseXlsxWorkbook } from '../src/xlsx.js';
import { parseReqIf, serializeReqIf } from '../src/reqif.js';
import { parseDelimitedTable, serializeDelimitedTable } from '../src/spreadsheet.js';
import { scanElements, stripMarkup } from '../src/xml.js';

/** Same-length rewrite inside a STORE-method archive, so ZIP offsets stay valid. */
function workbookWithCellRef(ref, dataRows = 0) {
    const rows = Array.from({ length: dataRows }, () => ({ a: 'x' }));
    const wb = Buffer.from(buildXlsxWorkbook([{ name: 'S', columns: [{ key: 'a', header: 'AAAAAAAAAA' }], rows }]));
    const from = 'r="A1" t="inlineStr" s="1"';
    const to = `r="${ref}1" t="inlineStr"`.padEnd(from.length, ' ');
    assert.equal(to.length, from.length);
    const raw = wb.toString('latin1');
    assert.ok(raw.includes(from));
    return Buffer.from(raw.replace(from, to), 'latin1');
}

test('xlsx: a column reference past XFD is rejected instead of allocating millions of cells', async () => {
    for (const ref of ['XFE', 'ZZZZ', 'ZZZZZZ', 'ZZZZZZZ']) {
        await assert.rejects(parseXlsxWorkbook(workbookWithCellRef(ref)), (err) => err.statusCode === 400);
    }
});

test('xlsx: the last legal Excel column still parses', async () => {
    const { sheets } = await parseXlsxWorkbook(workbookWithCellRef('XFD'));
    assert.equal(sheets[0].headers.length, 16384);
});

test('xlsx: a few KB of sparse rows under a very wide header hit the total cell budget', async () => {
    const bomb = workbookWithCellRef('XFD', 40);
    assert.ok(bomb.length < 20_000);
    await assert.rejects(parseXlsxWorkbook(bomb), (err) => err.statusCode === 400 && /cell limit/.test(err.message));
});

const roundTripDescription = (description) => parseReqIf(
    serializeReqIf({ requirements: [{ reqId: 'R-1', description }] })
).requirements[0].description;

test('reqif: comparison operators, angle brackets, ampersands and newlines survive a round trip', () => {
    for (const text of [
        'Latency shall be < 200 ms and > 50 ms.',
        'Reject if x<min or x>max',
        'Use <Esc> to cancel',
        'Line one\nLine two\ttabbed',
        'A &amp; B are literal; so is &lt;',
        'Quote " and apostrophe \' and  double  spaces'
    ]) {
        assert.equal(roundTripDescription(text), text);
    }
});

test('reqif: XHTML values still have their markup stripped, but escaped operators are kept', () => {
    const xml = '<REQ-IF><SPEC-OBJECT IDENTIFIER="so-1" LONG-NAME="R-1"><VALUES>'
        + '<ATTRIBUTE-VALUE-XHTML><DEFINITION><ATTRIBUTE-DEFINITION-XHTML-REF>ReqIF.Text</ATTRIBUTE-DEFINITION-XHTML-REF></DEFINITION>'
        + '<THE-VALUE><xhtml:div><xhtml:p>Value &lt; 5</xhtml:p><xhtml:p><xhtml:b>always</xhtml:b></xhtml:p></xhtml:div></THE-VALUE>'
        + '</ATTRIBUTE-VALUE-XHTML></VALUES></SPEC-OBJECT></REQ-IF>';
    assert.equal(parseReqIf(xml).requirements[0].description, 'Value < 5\nalways');
});

test('reqif: a ">" inside a quoted attribute does not truncate the tag', () => {
    const xml = '<REQ-IF><SPEC-OBJECT IDENTIFIER="so-1" LONG-NAME="R-1"><VALUES>'
        + '<ATTRIBUTE-VALUE-STRING THE-VALUE="a > b"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>ReqIF.Text</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>'
        + '</VALUES></SPEC-OBJECT></REQ-IF>';
    assert.equal(parseReqIf(xml).requirements[0].description, 'a > b');
});

test('reqif and xlsx: unclosed tags are parsed in linear time', () => {
    for (const opener of ['<SPEC-OBJECT a="1">', '<SPEC-RELATION a="1">', '<TITLE>', '<ATTRIBUTE-VALUE-STRING a="1">']) {
        const xml = opener.repeat(Math.ceil((2 * 1024 * 1024) / opener.length));
        const started = Date.now();
        parseReqIf(xml);
        assert.ok(Date.now() - started < 1000, `${opener} took ${Date.now() - started} ms`);
    }
});

test('csv: a bare quote inside an unquoted field is literal text', () => {
    const { records } = parseDelimitedTable('ID,Description,Priority\nR-1,Mount a 12" bracket,High\nR-2,Second,Low\n');
    assert.equal(records.length, 2);
    assert.equal(records[0].Description, 'Mount a 12" bracket');
    assert.equal(records[1].ID, 'R-2');
});

test('csv: an unterminated quoted field is an error, not one giant cell', () => {
    assert.throws(() => parseDelimitedTable('ID,Description\nR-1,"never closed\nR-2,x\n'), (err) => err.statusCode === 400);
});

test('csv: quoted fields, leading whitespace and semicolon delimiters', () => {
    assert.equal(parseDelimitedTable('a,b\n1, "x,y"\n').records[0].b, 'x,y');
    assert.deepEqual(parseDelimitedTable('ID;Description\nR-1;x, y\n').records[0], { ID: 'R-1', Description: 'x, y' });
    const text = serializeDelimitedTable(['a'], [['say "hi",\nthen leave']]);
    assert.equal(parseDelimitedTable(text).records[0].a, 'say "hi",\nthen leave');
});

test('xml: stripping markup leaves no raw "<" behind, whatever the nesting', () => {
    for (const input of ['<<b>>x', '<scr<script>ipt>alert(1)', 'a <b', '<', '<<<<', '<p title="<i>">x</p>']) {
        assert.ok(!stripMarkup(input).includes('<'), input);
    }
    assert.equal(stripMarkup('a<br/>b', () => ' '), 'a b');
    // A ">" inside a quoted attribute does not end the tag.
    assert.equal(stripMarkup('<p title="a>b">text</p>'), 'text');
});

test('xml: a tag name from the file is matched literally, not as a pattern', () => {
    // "." in an element name is legal XML and must not match "X".
    const [element] = scanElements('<a.b>one</aXb>two</a.b >', 'a\\.b');
    assert.equal(element.inner, 'one</aXb>two');
    assert.deepEqual([...scanElements('<row>1</rows></ro>', 'row')], []);
});

test('xml: hostile repetition stays linear', () => {
    const started = Date.now();
    stripMarkup('<'.repeat(1_000_000));
    stripMarkup('<a "'.repeat(250_000));
    [...scanElements(`${'<row>'.repeat(100_000)}${'</row '.repeat(100_000)}`, 'row')];
    assert.ok(Date.now() - started < 2000);
});
