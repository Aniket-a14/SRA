/**
 * Security Configuration
 * Generates Content Security Policy (CSP) headers based on environment
 */

export const getCSP = (isDev = false) => {
    const frontendUrl = (process.env.FRONTEND_URL || (isDev ? 'http://localhost:3001' : '')).trim().replace(/\/$/, '');
    const parsedOrigins = process.env.ALLOWED_ORIGINS
        ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
        : (isDev ? ["http://localhost:*", "https://*.vercel.app"] : ["https://*.vercel.app"]);

    const connectSources = [...new Set([
        "'self'",
        "https://generativelanguage.googleapis.com",
        ...(frontendUrl ? [frontendUrl] : []),
        ...(isDev ? ["http://localhost:*"] : []),
        ...parsedOrigins,
    ])];

    return {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: isDev
                ? [
                    "'self'",
                    "'unsafe-inline'",
                    "https://cdnjs.cloudflare.com",
                    "https://vercel.live",
                    "https://cdn.jsdelivr.net"
                ]
                : [
                    "'self'",
                    "https://cdnjs.cloudflare.com",
                    "https://vercel.live",
                    "https://cdn.jsdelivr.net"
                ],
            styleSrc: isDev
                ? [
                    "'self'",
                    "'unsafe-inline'",
                    "https://fonts.googleapis.com",
                    "https://cdnjs.cloudflare.com",
                    "https://cdn.jsdelivr.net"
                ]
                : [
                    "'self'",
                    "https://fonts.googleapis.com",
                    "https://cdnjs.cloudflare.com",
                    "https://cdn.jsdelivr.net"
                ],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: [
                "'self'",
                "data:",
                "https:",
                "https://cdnjs.cloudflare.com",
                "https://cdn.jsdelivr.net",
                "https://*.googleusercontent.com", // Auth images
                "https://avatars.githubusercontent.com" // GitHub images
            ],
            connectSrc: connectSources,
            frameSrc: ["'self'", "https://vercel.live"],
            frameAncestors: ["'none'"],
        }
    };
};
