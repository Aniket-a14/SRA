import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const retireSessionByToken = jest.fn();

jest.unstable_mockModule('../../src/services/auth/sessionService.js', () => ({
    validateSession: jest.fn(),
    rotateSession: jest.fn(),
    revokeSession: jest.fn(),
    revokeSessions: jest.fn(),
    retireSessionByToken,
    getUserSessions: jest.fn(),
    createSession: jest.fn(),
    isSessionActive: jest.fn(),
    hashRefreshToken: jest.fn()
}));

const { startBrowserSession, REFRESH_TOKEN_COOKIE } = await import('../../src/controllers/authController.js');

const signIn = async (cookies) => {
    const res = { cookie: jest.fn() };
    await startBrowserSession({ cookies }, res, 'new-token');
    return res;
};

beforeEach(() => {
    retireSessionByToken.mockReset();
});

describe('startBrowserSession', () => {
    it('ends the session the browser was holding before setting the new cookie', async () => {
        const res = await signIn({ [REFRESH_TOKEN_COOKIE]: 'old-token' });

        expect(retireSessionByToken).toHaveBeenCalledWith('old-token');
        expect(res.cookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE, 'new-token', expect.any(Object));
    });

    it('retires nothing for a browser with no session', async () => {
        await signIn(undefined);
        await signIn({ [REFRESH_TOKEN_COOKIE]: 'new-token' });

        expect(retireSessionByToken).not.toHaveBeenCalled();
    });

    it('still signs the user in if the old session cannot be removed', async () => {
        retireSessionByToken.mockRejectedValueOnce(new Error('database unavailable'));

        const res = await signIn({ [REFRESH_TOKEN_COOKIE]: 'old-token' });

        expect(res.cookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE, 'new-token', expect.any(Object));
    });
});
