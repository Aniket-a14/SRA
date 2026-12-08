import { startBrowserSession } from './authController.js';
import { registerOrganizationAccount } from '../services/auth/orgSignupService.js';

export const signupOrganization = async (req, res, next) => {
    try {
        const { email, password, name, organizationName, slug, domain } = req.body;
        if (!email || !password || !organizationName) {
            const error = new Error('Email, password, and organizationName are required');
            error.statusCode = 400;
            throw error;
        }

        const ip = req.ip;
        const userAgent = req.headers['user-agent'];

        const result = await registerOrganizationAccount(
            { email, password, name, organizationName, slug, domain },
            userAgent,
            ip
        );
        await startBrowserSession(req, res, result.refreshToken);
        res.status(201).json({
            user: result.user,
            token: result.token,
            organization: result.organization
        });
    } catch (error) {
        next(error);
    }
};
