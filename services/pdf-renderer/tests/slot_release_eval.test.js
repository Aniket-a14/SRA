import { jest, it, expect, afterEach } from '@jest/globals';
import fs from 'node:fs/promises';
import request from 'supertest';
import { createApp } from '../src/app.js';

/**
 * Every way a compile can fail must give its job slot back. Each schedule below makes some
 * requests fail at a different step (creating the work folder, writing the source, the
 * compiler throwing, the compiler reporting failure), then sends a burst of concurrent
 * requests. Pass: the whole burst compiles, so no failure stranded a slot.
 */

const tex = '\\documentclass{article}\\begin{document}x\\end{document}';
const enospc = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });

afterEach(() => jest.restoreAllMocks());

it.each([
    { name: 'work folder fails 3 times in a row', fail: ['mkdtemp', 'mkdtemp', 'mkdtemp'] },
    { name: 'work folder fails on every other request', fail: ['mkdtemp', null, 'mkdtemp', null, 'mkdtemp'] },
    { name: 'source write fails twice', fail: ['writeFile', 'writeFile'] },
    { name: 'compiler throws twice', fail: ['throw', 'throw'] },
    { name: 'compiler reports failure twice', fail: ['report', 'report'] },
    { name: 'a mix of every failure', fail: ['mkdtemp', 'writeFile', 'throw', 'report', 'mkdtemp'] }
])('$name: a later burst still compiles', async ({ fail }) => {
    process.env.NODE_ENV = 'test';
    let current = null;
    const compiler = jest.fn(async () => {
        if (current === 'throw') throw new Error('tectonic crashed');
        if (current === 'report') return { success: false, failure: { code: 'compile', message: 'bad tex' } };
        return { success: true, pdfBuffer: Buffer.from('%PDF-ok') };
    });
    const realMkdtemp = fs.mkdtemp.bind(fs);
    const realWriteFile = fs.writeFile.bind(fs);
    jest.spyOn(fs, 'mkdtemp').mockImplementation((...args) => (current === 'mkdtemp' ? Promise.reject(enospc()) : realMkdtemp(...args)));
    jest.spyOn(fs, 'writeFile').mockImplementation((...args) => (current === 'writeFile' ? Promise.reject(enospc()) : realWriteFile(...args)));
    const app = createApp({ compiler });

    for (const step of fail) {
        current = step;
        const res = await request(app).post('/compile').send({ tex });
        if (step === null) expect(res.status).toBe(200);
        else expect(res.status).not.toBe(200);
    }

    current = null;
    const burst = await Promise.all(Array.from({ length: 4 }, () => request(app).post('/compile').send({ tex })));
    expect(burst.map((r) => r.status)).toEqual([200, 200, 200, 200]);
});
