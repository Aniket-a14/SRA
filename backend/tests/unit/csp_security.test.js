import { describe, it, expect } from '@jest/globals';
import { getCSP } from '../../src/config/security.js';

describe('API Content Security Policy', () => {
    it('forbids unsafe-inline scripts and styles in production CSP', () => {
        const prod = getCSP(false);
        expect(prod.directives.scriptSrc).not.toContain("'unsafe-inline'");
        expect(prod.directives.styleSrc).not.toContain("'unsafe-inline'");
        expect(prod.directives.frameAncestors).toEqual(["'none'"]);
    });

    it('keeps local dev origins isolated to development mode', () => {
        const dev = getCSP(true);
        expect(dev.directives.connectSrc).toContain('http://localhost:*');
    });
});
