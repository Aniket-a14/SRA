import { searchGoldStandardFragments } from '../services/knowledge/ragService.js';
import { successResponse } from '../utils/response.js';

export const suggestReuse = async (req, res, next) => {
    try {
        const { query, type, projectId = null, organizationId = null } = req.body;

        if (!query) {
            const error = new Error('Search query is required');
            error.statusCode = 400;
            throw error;
        }

        const suggestions = await searchGoldStandardFragments(
            query,
            type,
            req.user.userId,
            ...(projectId || organizationId ? [{ projectId, organizationId }] : [])
        );

        return successResponse(res, {
            suggestions,
            count: suggestions.length
        }, "Recycling suggestions retrieved");
    } catch (error) {
        next(error);
    }
};
