import { describe, it, expect } from '@jest/globals';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { buildProgram } from '../src/program.js';

/**
 * Every `sra ...` line a reader is shown, on the website and in the READMEs, must be a command
 * this CLI accepts. The docs used to teach `analyze --input --watch`, `issues pull` and
 * `auth login --token`, none of which existed.
 */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SOURCES = [
    'README.md',
    'cli/README.md',
    'frontend/lib/docs-data.ts',
    'frontend/content/developers.ts',
    'frontend/components/docs/docs-overview-client.tsx',
    'frontend/components/landing/developers-section.tsx',
    'frontend/components/landing/how-it-works-section.tsx',
    'frontend/components/landing/features-section.tsx',
    ...fs.readdirSync(`${ROOT}frontend/content/changelog`)
        .filter((file) => file.endsWith('.mdx'))
        .map((file) => `frontend/content/changelog/${file}`)
].filter((file) => fs.existsSync(ROOT + file));

/** Lines that read as something to type: at the start of a line, a code span or a shell chain. */
function commandLines(text) {
    const unescaped = text.replace(/\\n/g, '\n').replace(/\\`/g, '`');
    const pattern = /(?:^[ \t]*(?:\$ |- )?|`|"\$ |&& |\| |code: [`"])sra ([^\n`"#&|;)]*)/gm;
    return [...unescaped.matchAll(pattern)].map((m) => m[1].trim()).filter(Boolean);
}

/** "(a | b | c)" in a help text lists the only values accepted. */
const choices = (description) => /\(([\w-]+(?: \| [\w-]+)+)\)/.exec(description || '')?.[1].split(' | ');

function problemWith(program, line) {
    const words = line.split(/\s+/);
    let command = program;
    const chain = [program];
    let i = 0;
    for (; i < words.length; i += 1) {
        const next = command.commands.find((c) => c.name() === words[i] || c.aliases().includes(words[i]));
        if (!next) break;
        command = next;
        chain.push(next);
    }
    // `sra --version` and `sra <command> --help` name no command.
    if (command === program) return /^[-<]/.test(words[0]) ? null : `no command "${words[0]}"`;

    const rest = words.slice(i);
    const options = chain.flatMap((c) => c.options);
    for (let j = 0; j < rest.length; j += 1) {
        const word = rest[j];
        if (!word.startsWith('-') || word === '-') continue;
        const [flag] = word.split('=');
        if (flag === '--help' || flag === '--verbose') continue;
        const option = options.find((o) => o.long === flag || o.short === flag);
        if (!option) return `"${command.name()}" has no option ${flag}`;
        const allowed = choices(option.description);
        const value = rest[j + 1];
        if (allowed && value && !value.startsWith('<') && !allowed.includes(value)) {
            return `${flag} does not accept "${value}"`;
        }
    }

    const first = rest[0];
    if (first && !first.startsWith('-')) {
        if (command.registeredArguments.length === 0) return `"${command.name()}" takes no argument "${first}"`;
        const actions = choices(command.description());
        if (actions && !actions.includes(first)) return `"${command.name()}" has no action "${first}"`;
    }
    return null;
}

describe('documented commands', () => {
    const program = buildProgram();

    it('would catch the examples that were wrong', () => {
        for (const line of ['analyze --input a.md', 'issues pull', 'export --format latex-pdf', 'auth login --token x', 'sync --output f']) {
            expect(problemWith(program, line)).not.toBeNull();
        }
        expect(problemWith(program, 'analyze a.md --format ieee830')).toBeNull();
    });

    it.each(SOURCES)('%s shows only real commands', (file) => {
        const lines = commandLines(fs.readFileSync(ROOT + file, 'utf8'));
        const wrong = lines.map((line) => [line, problemWith(program, line)]).filter(([, problem]) => problem);
        expect(wrong).toEqual([]);
    });

    it('the CLI README mentions every command and subcommand', () => {
        const readme = fs.readFileSync(`${ROOT}cli/README.md`, 'utf8');
        const missing = program.commands.flatMap((command) => {
            const names = command.commands.length
                ? command.commands.map((c) => `${command.name()} ${c.name()}`)
                : [command.name()];
            return names.filter((name) => !readme.includes(`sra ${name}`));
        });
        expect(missing).toEqual([]);
    });
});
