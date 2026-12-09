import { describe, it, expect, jest } from '@jest/globals';

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { isPlausibleEmail } = await import('../../src/services/superAdmin/adminService.js');
const { webhookKind } = await import('../../src/services/superAdmin/opsNotifier.js');
const { sanitizeDfdNodeId } = await import('../../src/utils/dfdMermaid.js');
const { inspectDiagramSyntax } = await import('../../src/utils/mermaidUtils.js');
const { stripTags } = await import('../../src/services/templateCompilerService.js');

describe('isPlausibleEmail', () => {
    it.each(['a@b.co', 'first.last+tag@sub.example.com'])('accepts %s', (v) => {
        expect(isPlausibleEmail(v)).toBe(true);
    });

    it.each(['', 'plain', '@b.co', 'a@', 'a@b', 'a@b.', 'a@.co', 'a@@b.co', 'a b@c.co', 'a@b c.co', null, undefined, 42])(
        'rejects %p',
        (v) => {
            expect(isPlausibleEmail(v)).toBe(false);
        }
    );

    it('answers instantly for the string that made the old pattern backtrack', () => {
        const hostile = `!@${'!.'.repeat(100000)}`;
        const started = Date.now();
        expect(isPlausibleEmail(hostile)).toBe(false);
        expect(Date.now() - started).toBeLessThan(100);
    });
});

describe('webhookKind', () => {
    it('recognises the real Slack and Discord webhook hosts', () => {
        expect(webhookKind('https://hooks.slack.com/services/T/B/x')).toBe('slack');
        expect(webhookKind('https://discord.com/api/webhooks/1/abc')).toBe('discord');
        expect(webhookKind('https://discordapp.com/api/webhooks/1/abc')).toBe('discord');
    });

    it('does not trust a look-alike URL that only contains the name', () => {
        expect(webhookKind('https://evil.example/hooks.slack.com')).toBe('generic');
        expect(webhookKind('https://hooks.slack.com.evil.example/x')).toBe('generic');
        expect(webhookKind('https://evil.example/?u=discord.com/api/webhooks')).toBe('generic');
        expect(webhookKind('https://discord.com/other')).toBe('generic');
    });

    it('treats an unparseable value as a generic webhook', () => {
        expect(webhookKind('not a url')).toBe('generic');
    });
});

describe('sanitizeDfdNodeId', () => {
    it('keeps its existing behaviour', () => {
        expect(sanitizeDfdNodeId('  user-db  ')).toBe('user_db');
        expect(sanitizeDfdNodeId('__x__')).toBe('x');
        expect(sanitizeDfdNodeId('1st')).toBe('dfd_1st');
        expect(sanitizeDfdNodeId('___', 4)).toBe('N5');
    });

    it('stays fast on a very long run of underscores', () => {
        const started = Date.now();
        expect(sanitizeDfdNodeId(`${'_'.repeat(200000)}!`)).toBe('N1');
        expect(Date.now() - started).toBeLessThan(200);
    });
});

describe('inspectDiagramSyntax arrow checks', () => {
    it('still flags flowchart arrows in C4 and gitGraph diagrams', () => {
        const c4 = inspectDiagramSyntax('C4Context\nPerson(a, "A")\nSystem(b, "B")\na --> b');
        expect(c4.join(' ')).toMatch(/Rel\(/);
        const git = inspectDiagramSyntax('gitGraph\ncommit\nmain --> dev');
        expect(git.join(' ')).toMatch(/commit\/branch/);
    });

    it('does not flag a C4 line that already uses Rel(...)', () => {
        const ok = inspectDiagramSyntax('C4Context\nPerson(a, "A")\nSystem(b, "B")\nRel(a, b, "uses")');
        expect(ok.join(' ')).not.toMatch(/Rel\(/);
    });

    it('does not throw when a line is not a string', () => {
        expect(() => inspectDiagramSyntax(['graph TD', 'A --> B'])).not.toThrow();
    });
});

describe('stripTags', () => {
    it('removes tags and keeps text', () => {
        expect(stripTags('Cold <strong>Chain</strong> <em>Controls</em>')).toBe('Cold Chain Controls');
    });

    it('leaves nothing tag-like behind from nested or broken tags', () => {
        expect(stripTags('<scr<b>ipt>alert(1)')).not.toMatch(/<script/i);
        expect(stripTags('a<b')).toBe('a');
        expect(stripTags('x > y')).toBe('x > y');
    });
});
