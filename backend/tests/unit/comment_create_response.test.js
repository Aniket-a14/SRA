import { jest, describe, it, expect } from '@jest/globals';

jest.unstable_mockModule('../../src/services/commentService.js', () => ({
    createAnalysisComment: jest.fn(async () => ({ id: 'c1' })),
    listAnalysisComments: jest.fn(),
    updateAnalysisComment: jest.fn(),
    deleteAnalysisComment: jest.fn()
}));

const { postComment } = await import('../../src/controllers/collabController.js');

describe('POST comment', () => {
    it('answers 201 with a text message', async () => {
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        const next = jest.fn();
        await postComment({ user: { userId: 'u1' }, params: { id: 'a1' }, body: {} }, res, next);
        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith({ success: true, message: 'Comment added', data: { comment: { id: 'c1' } } });
    });
});
