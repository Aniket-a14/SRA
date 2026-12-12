# Retrieval eval

Answers one question: given a change brief, does SRA bring back the right earlier requirements?

```bash
pnpm --filter backend run eval:retrieval          # this checkout, fails under the pass line
backend/evals/retrieval/run.sh --ref origin/main  # another commit, measurement only
```

Needs Docker and the Cloudflare embedding credentials in `backend/.env`. Only those lines of
`.env` are read. The database is a throwaway pgvector container on this machine, and the runner
refuses any other host. It sends only the synthetic text in `corpus.js` and stays well inside the
free daily quota.

## What it does

1. Finalizes 13 synthetic workspace documents (9 formats, revised versions, look-alike products
   from two other accounts) and one personal sentinel through the real `finalizeAnalysis` controller.
2. Searches with 22 change briefs through the real `retrieveContext`, scoped to a project the way
   drafting is.
   No AI key is configured, so no name check runs and finalize shares nothing; the runner then
   shares the outside account's statements itself, to measure what reading the pool returns.
3. Checks same-organization cross-project briefs, personal/workspace isolation, and direct previous-version and linked-document rows.
4. Runs twice: with vector search (`platform_hybrid`) and keyword only (`lexical_only`, which is
   what an organization gets until its embeddings policy opts in).

## Pass line

| Check | Needed |
|---|---|
| Superseded statements returned | 0 |
| Another organization's statements returned | 0 |
| Our statements returned to an outside account | 0 |
| Organization chunks in the shared pool | 0 |
| Planted emails and phone numbers left in the index | 0 |
| Personal/cross-workspace leakage | 0 |
| Previous finalized version or linked rows missing | 0 |
| Wanted statements present in the index | 100% |
| Recall@10, vector search, in project | 0.90 or more |
| Recall@10, vector search, another project in the same organization | 0.80 or more |
| Requirement named by ID, vector recall@10 | 1.00 |
| Requirement named by ID, vector MRR | 0.90 or more |
| Recall@10, keyword only, in project | 0.48 or more |
| Dependent rows returned when one requirement changes | every one, both modes |

## Last run (12 December 2026)

| Check | main | this change | Needed |
|---|---|---|---|
| Vector, in project, recall@5 | 0.68 | 0.74 | none |
| Vector, in project, recall@10 | 0.90 | 0.93 | 0.90 |
| Vector, in project, MRR | 0.71 | 0.82 | none |
| Vector, another project in the same organization, recall@10 | 0.00 | 0.75 | 0.80 (**fails**) |
| Requirement named by ID, vector MRR | 0.50 | 1.00 | 0.90 |
| Dependent rows returned when one requirement changes | 6 of 9 (search only) | 9 of 9 | all |
| Keyword only, in project, recall@10 | 0.475 | 0.475 | 0.48 (**fails**) |
| Every "must be 0" check | | 0 | 0 |

The cross-project miss is one statement: a second project's consent rule ranks sixth among the
other projects' hits, and they may displace only two of this project's ten places. The keyword mark
is main's 0.475 written as 0.48. The 6 of 9 is the same request run through search alone, before
links were followed. Twenty briefs is a small set: one brief moves recall by five points.

## What it does not tell you

- The corpus is small and written by us, so it flatters the system. Real documents would be a
  harder test.
- Names are left as written. The model check that keeps a statement naming a person out of the
  shared pool is not made here; the unit suite covers that gate.
- The cross-project and direct-history checks use a small synthetic corpus; real workspaces may
  have different naming and role patterns.
