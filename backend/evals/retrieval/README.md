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

1. Finalizes 13 synthetic documents (9 formats, revised versions, look-alike products from two
   other accounts) through the real `finalizeAnalysis` controller.
2. Searches with 22 change briefs through the real `retrieveContext`, scoped to a project the way
   drafting is.
   No AI key is configured, so no name check runs and finalize shares nothing; the runner then
   shares the outside account's statements itself, to measure what reading the pool returns.
3. Runs twice: with vector search (`platform_hybrid`) and keyword only (`lexical_only`, which is
   what an organization gets until its embeddings policy opts in).

## Pass line

| Check | Needed |
|---|---|
| Superseded statements returned | 0 |
| Another organization's statements returned | 0 |
| Our statements returned to an outside account | 0 |
| Organization chunks in the shared pool | 0 |
| Planted emails and phone numbers left in the index | 0 |
| Wanted statements present in the index | 100% |
| Recall@10, vector search, in project | 0.85 or more |
| Recall@10, keyword only, in project | 0.45 or more |

## Results, 12 December 2026

| | before (`772ff6f`) | after |
|---|---|---|
| Wanted statements in the index | 33% | 100% |
| Recall@10 in project, vector | 0.40 | 0.90 |
| Recall@10 in project, keyword only | 0.28 | 0.48 |
| Requirement named by ID, recall@10 | 0.00 | 1.00 |
| Asking about another project, recall@10 | 0.00 | 0.00 |

## What it does not tell you

- The corpus is small and written by us, so it flatters the system. Real documents would be a
  harder test.
- Names are left as written. The model check that keeps a statement naming a person out of the
  shared pool is not made here; the unit suite covers that gate.
- Asking about another project scores zero because search is still limited to one project.
- Look-alike statements from the shared pool do appear in results. That is the pool working, but
  nothing yet ranks your own work above it.
- Results named by ID are found, but not ranked first.
