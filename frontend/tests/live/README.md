# Live checks

Browser checks against a **deployed** frontend. Run them after a deploy to see what users get.

```bash
SMOKE_URL=https://sra-xi.vercel.app pnpm --filter frontend run test:live
```

- The backend is never called. `mock-backend.ts` answers every fetch and XHR in the browser, refuses
  event streams and beacons, and gives anything unlisted a 404. Nothing is written to production and
  no account is created.
- So this proves the frontend that shipped, not the backend behind it. Backend health is the
  `/api/health/ready` check.
- Separate from `tests/e2e`: that suite starts its own server and runs on every change; this one
  needs `SMOKE_URL` and is not part of `pnpm test` or CI.
- When the app's wording or layout changes on purpose, update `first-run.live.spec.ts` the same way
  you update `tests/e2e/first-run.spec.ts`.
