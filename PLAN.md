# Prisma project plan

Predictable infrastructure for unpredictable AI providers.

## Status on 15 December 2026

- Phase 0 is complete. Module 1 tests and quality checks passed, and Ayush approved the initial local commit. The next Git action is to push after approval.
- Estimated total budget is 10–14 focused hours. Actual focused development time has not been recorded. Target submission is the morning of 16 December 2026 (IST).
- The Supabase development connection through the Session pooler is verified with the configured CA. GitHub is the repository host and Render is the deployment target. The GitHub repository is planned as `prisma-gateway` and the npm package as `prisma-llm-gateway`.
- Gemini is the first provider candidate. Gemini access is unverified and Grok (xAI) is optional if credentials become available. Before integration, verify the chosen model, API behavior, pricing, and usage fields against official documentation.

## Roadmap

| Step | Scope |
| --- | --- |
| Phase 0 | Confirm assignment scope, development rules, and roadmap. |
| 1 | Set up the Node.js/Express foundation, validated configuration, Supabase connection through `pg`, and test infrastructure. |
| 2 | Define the provider adapter contract and integrate the first real provider with a local-only verification path. |
| 3 | Issue, authenticate, and revoke hashed virtual API keys. |
| 4 | Enforce atomic request quotas and persist admission in the same transaction. |
| 5 | Persist token counts and estimated cost, and expose per-key usage and spend. |
| 6 | Wire the authenticated chat endpoint and implement bounded provider failure handling. |
| 7 | Expose owned request traces and verify authorization and redaction. |
| 8 | Run integration tests, deploy to Render, and smoke-test the public URL. |
| 9 | Finish the working example request, submission docs, and optional five-minute walkthrough. |

## Design and checks

- Build one modular Express service with a documented, non-streaming subset of the OpenAI chat completion API. Use Zod, Pino, Vitest, Supertest, ESLint, and Prettier.
- Start with `api_keys`, `requests`, and `provider_attempts`. Keep the logical request separate from each upstream attempt. An admitted request consumes one quota unit even if the provider fails. Persist usage before success and mark unknown token counts and cost explicitly.
- Finalize the fallback policy in Module 6. Any second attempt must fit the overall deadline and be triggered by a classified transient failure. Cross-provider fallback depends on a second credential. Document the potential for upstream work or cost even when an attempt times out.
- Run the Last Five Requests Challenge on real PostgreSQL with a controlled provider. A key with five requests left receives 20 concurrent calls. Expect five admissions, 15 budget rejections, five provider calls, and matching database counters. Record the observed results after execution.
- Prioritize the deployed gateway, working example request, source repository, `DECISIONS.md`, and `AI-LOG.md`. Defer stretch work until the core is tested and deployed.
