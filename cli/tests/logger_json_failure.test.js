import { jest, describe, it, expect, afterEach } from '@jest/globals';
import { logger } from '../src/utils/logger.js';

describe('--json mode', () => {
    afterEach(() => { logger.setJsonMode(false); jest.restoreAllMocks(); });

    it('reports a failed step on stderr and keeps stdout clean', () => {
        const out = jest.spyOn(console, 'log').mockImplementation(() => {});
        const err = jest.spyOn(console, 'error').mockImplementation(() => {});
        logger.setJsonMode(true);
        logger.startSpinner('Waiting for the pipeline...');
        logger.stopSpinner(false, 'Analysis failed.');
        expect(err.mock.calls.flat().join(' ')).toContain('Analysis failed.');
        expect(out).not.toHaveBeenCalled();
    });

    it('stays quiet about a successful step', () => {
        const out = jest.spyOn(console, 'log').mockImplementation(() => {});
        const err = jest.spyOn(console, 'error').mockImplementation(() => {});
        logger.setJsonMode(true);
        logger.stopSpinner(true, 'Specification generated.');
        expect(out).not.toHaveBeenCalled();
        expect(err).not.toHaveBeenCalled();
    });
});
