import { NextRequest, NextResponse } from "next/server";

/**
 * Per-request CSP nonce.
 *
 * The policy previously carried `script-src 'unsafe-inline'`, which is the one directive
 * that makes the rest of a CSP largely decorative: with it, an injected `<script>` executes
 * like any other, so the policy stops being a defence against XSS and becomes a list of
 * hosts. That mattered here more than usual, because the access token lives in page memory
 * and is readable by any script that runs — an injected script doesn't need to touch storage
 * to steal it.
 *
 * A nonce cannot be a static header — it must differ per response, or it is just a password
 * an attacker can read off the page — so the policy moves out of next.config.ts and is built
 * here. Next.js reads the nonce back out of this header and stamps it on its own bootstrap
 * and hydration scripts.
 *
 * `'strict-dynamic'` lets a script that was allowed by the nonce load the chunks it needs,
 * which is what makes this work with Next's dynamic imports without allowlisting every path.
 * In browsers that honour it, the host allowlist is ignored; the hosts stay for older ones.
 *
 * COST, stated plainly: reading a per-request value opts pages out of static rendering. For
 * an app whose main surfaces are already dynamic and behind auth this is the right trade,
 * but the marketing page pays for it too.
 *
 * `style-src 'unsafe-inline'` deliberately remains. React sets inline styles, and there is
 * no nonce path for those short of restructuring the component layer — a much larger change
 * for a much smaller gain, since injected CSS is not injected script.
 */
const isProd = process.env.NODE_ENV === "production";

function resolveBackendOrigin(): string | null {
    const raw = (process.env.NEXT_PUBLIC_BACKEND_URL || "").trim();
    if (!raw) return isProd ? "https://sra-backend-six.vercel.app" : null;
    try {
        return new URL(raw).origin;
    } catch {
        return null;
    }
}

function isStaticPublicPath(pathname: string): boolean {
    return (
        pathname === "/" ||
        pathname === "/pricing" ||
        pathname === "/privacy" ||
        pathname === "/terms" ||
        pathname === "/changelog" ||
        pathname === "/developers" ||
        pathname === "/docs" ||
        pathname.startsWith("/docs/")
    );
}

export function proxy(request: NextRequest) {
    const pathname = request.nextUrl.pathname;
    const isStaticRoute = isStaticPublicPath(pathname);
    const nonce = isStaticRoute ? null : Buffer.from(crypto.randomUUID()).toString("base64");
    const backendOrigin = resolveBackendOrigin();
    const isHttpsRequest = request.nextUrl.protocol === "https:"
        || request.headers.get("x-forwarded-proto") === "https";
    const backendIsHttp = Boolean(backendOrigin?.startsWith("http://"));

    // 'unsafe-eval' is required by Next's dev-mode Fast Refresh; production never needs it.
    const devOnlyScript = isProd ? "" : " 'unsafe-eval'";
    const devOnlyConnect = isProd ? "" : " http://localhost:* http://127.0.0.1:*";
    const connectBackend = backendOrigin ? ` ${backendOrigin}` : "";
    const upgradeDirective = (isProd && !backendIsHttp && (isHttpsRequest || !backendOrigin))
        ? ["upgrade-insecure-requests"]
        : [];
    // Public marketing and docs pages prerender statically at build time, so per-request
    // nonces cannot be stamped into their HTML; dynamic app and auth routes retain strict
    // cryptographic nonces via headers().
    const scriptPolicy = nonce
        ? `'self' 'nonce-${nonce}' 'strict-dynamic'${devOnlyScript} https://vercel.live https://*.vercel.live`
        : `'self' 'unsafe-inline'${devOnlyScript} https://vercel.live https://*.vercel.live`;

    const csp = [
        `default-src 'self'`,
        `script-src ${scriptPolicy}`,
        `style-src 'self' 'unsafe-inline'`,
        `img-src 'self' data: https:`,
        `font-src 'self'`,
        `connect-src 'self' https://generativelanguage.googleapis.com${connectBackend} https://vercel.live https://*.vercel.live${devOnlyConnect}`,
        `frame-src 'self' https://vercel.live https://*.vercel.live`,
        `frame-ancestors 'none'`,
        `base-uri 'self'`,
        `form-action 'self' https://www.overleaf.com`,
        `object-src 'none'`,
        ...upgradeDirective,
    ].join("; ");

    const requestHeaders = new Headers(request.headers);
    if (nonce) {
        requestHeaders.set("x-nonce", nonce);
    }
    requestHeaders.set("Content-Security-Policy", csp);

    const response = NextResponse.next({ request: { headers: requestHeaders } });
    response.headers.set("Content-Security-Policy", csp);
    return response;
}

export const config = {
    matcher: [
        /*
         * Everything except static assets and prefetches. Static files are served straight
         * from the CDN and carry no script of ours; running middleware for them would spend
         * a request generating a nonce nothing reads.
         */
        {
            source: "/((?!_next/static|_next/image|favicon\\.ico|robots\\.txt|sitemap\\.xml|manifest\\.webmanifest|icon|apple-icon|opengraph-image|twitter-image|docs/[^/]+/opengraph-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2)$).*)",
            missing: [
                { type: "header", key: "next-router-prefetch" },
                { type: "header", key: "purpose", value: "prefetch" },
            ],
        },
    ],
};
