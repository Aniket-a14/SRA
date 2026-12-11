/**
 * Redis errors, made safe to log.
 *
 * ioredis attaches the command that failed to every reply error as `err.command = { name, args }`.
 * For an ordinary GET that is harmless, but when the AUTH (or HELLO) handshake is refused the
 * args are `['default', '<the Redis password>']`. Anything that logs the whole error object then
 * writes the password into the log: `console.error(err)` prints it through util.inspect, and
 * pino's error serializer copies every enumerable property, `command` included.
 *
 * That is how the password reached the Vercel runtime logs on 2026-12-09: express-rate-limit's
 * default logger printed each WRONGPASS error from the Redis store in full (Linear ANI-5).
 *
 * The rule is: never hand a Redis error to a logger as-is. Pass it through `redactRedisError`
 * first, which keeps what helps debugging (name, message, code, which command failed) and drops
 * the arguments, which are where credentials and user data live.
 */

// Greedy up to the last `@` before whitespace: a password may itself contain `/`, `@`, `?` or
// `#` (a misconfigured REDIS_URL can hold it unencoded), and stopping at any of them would leave
// the rest of it visible. Masking a little too much is harmless.
const URL_CREDENTIALS = /(rediss?:\/\/)(\S*)@/gi;

/**
 * A span that crosses `?` or `#` and has no `:` is a query or fragment with an `@` in it, as in
 * `redis://cache?next=user@other`, not credentials: a password always comes after a `:` in the
 * userinfo. Masking it would hide the host and leave nothing secret behind.
 */
const isQueryOrFragmentOnly = (span) => /[?#]/.test(span) && !span.includes(':');

/** Masks `redis://user:password@host` style credentials inside free text. */
export const scrubRedisUrl = (text) => String(text ?? '').replace(
    URL_CREDENTIALS,
    (match, scheme, span) => (isQueryOrFragmentOnly(span) ? match : `${scheme}[Redacted]@`)
);

/**
 * A plain, log-safe copy of a Redis (or any) error.
 *
 * @param {unknown} err
 * @returns {{ name?: string, message: string, code?: string, command?: string } | unknown}
 */
export function redactRedisError(err) {
    if (!err || typeof err !== 'object') {
        return typeof err === 'string' ? scrubRedisUrl(err) : err;
    }

    const safe = { message: scrubRedisUrl(err.message) };
    if (err.name) safe.name = String(err.name);
    if (err.code) safe.code = String(err.code);
    // The command name says which call failed (auth, evalsha, ...); its args never leave here.
    if (err.command && typeof err.command === 'object' && err.command.name) {
        safe.command = String(err.command.name);
    }
    return safe;
}
