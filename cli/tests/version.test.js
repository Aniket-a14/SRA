import fs from 'node:fs';
import { MIN_NODE_VERSION, satisfiesMinimum } from '../src/lib/version.js';

describe('Node.js minimum', () => {
    it('comes from package.json engines, so doctor and the manifest cannot drift', () => {
        const engines = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).engines.node;
        expect(engines).toBe(`>=${MIN_NODE_VERSION}`);
        expect(MIN_NODE_VERSION).toBe('26.0.0');
    });

    it.each([
        ['v26.0.0', true], ['v26.9.0', true], ['v26.13.1', true], ['v27.0.0', true],
        ['v24.22.1', false], ['v22.13.1', false], ['v20.19.0', false]
    ])('%s satisfies >=26.0.0: %s', (v, ok) => {
        expect(satisfiesMinimum(v)).toBe(ok);
    });
});
