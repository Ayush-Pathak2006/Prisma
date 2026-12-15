# Prisma AI usage

## 15 December 2026 — Module 1

- **Tool and contribution.** Codex drafted the foundation, walked through the code, wrote the tests, and ran the local and live checks.
- **Ayush’s contribution.** Ayush approved the plan, asked about configuration validation, pooling, TLS, and shutdown, and configured the Supabase URI and CA locally.
- **AI correction.** Codex initially selected ESLint 9. npm reported that it was end-of-life, and Codex verified the support status and updated to ESLint 10 before verification.
- **Verification.** [Automated tests](tests/) checked input validation, readiness behavior, and redaction. The first live TLS check failed. The rerun with the configured CA passed, with 17 total tests passing.
- **Personal reflections.** Ayush’s notes on what he learned are pending his input.

## 15 December 2026 — Module 2

- **Tool and contribution.** Codex checked provider documentation, implemented the shared chat client and Gemini profile, and ran the stub tests and live smoke check.
- **Ayush’s override.** Codex proposed a Gemini-specific adapter first. Ayush asked for a reusable provider client that can accommodate more LLMs as credentials become available. The revised plan separates server-side provider settings from the shared HTTP request path.
- **Review and evidence.** Ayush configured the key locally and discussed how the provider factory selects the profile and credential before approving tests. The [provider suite](tests/providers.test.js) passed 27 cases. A live Gemini request returned text and token usage, with no credential or response text printed by the smoke command.

## 15 December 2026 — Module 3

- **Tool and contribution.** Codex implemented key issuance, authentication, revocation, and the SQL migration, then added HTTP and PostgreSQL lifecycle tests.
- **Ayush’s contribution.** Ayush approved the implementation and asked Codex to verify it before pushing. The tests used generated fixture keys.
- **Verification.** All 63 tests passed with Supabase enabled. The [database test](tests/keys.integration.test.js) checked stored digests, successful authentication, rejection after revocation, and preservation of the first revocation timestamp. Its changes were rolled back.

## 15 December 2026 — Module 4

- **Tool and contribution.** Codex checked PostgreSQL’s locking and transaction behavior, implemented the atomic admission statement, and built the service and integration tests.
- **Ayush’s contribution.** Ayush approved the design, reviewed the implementation walkthrough, and authorized testing and publishing after verification.
- **Verification.** All 73 tests passed with Supabase enabled. The [budget integration tests](tests/budget.integration.test.js) observed five admissions, 15 denials, five stub calls, and five inserted admission rows for 20 attempts.

## 15 December 2026 — Module 5

- **Tool and contribution.** Codex checked the published token rates, implemented fixed-precision usage accounting, and added tests for pricing, authorization, and PostgreSQL persistence.
- **Ayush’s contribution.** Ayush approved the plan, requested the implementation, and authorized testing after the walkthrough.
- **Verification.** All 94 tests passed with Supabase enabled. The [usage integration test](tests/usage.integration.test.js) verified two-key isolation, priced and unknown usage, and protection against duplicate or wrong-owner writes. It rolled back its test rows.

## 15 December 2026 — Module 6

- **Tool and contribution.** Codex wired the chat endpoint, added bounded retry behavior, and tested response timing and terminal failure handling.
- **Ayush’s contribution.** Ayush approved implementation and requested testing and publication.
- **Verification.** The Supabase-enabled suite passed 116 tests with one live Gemini check skipped. That [live gateway check](tests/gateway.integration.test.js) passed separately, consuming one quota unit and storing the reported token counts. The fixture rows were removed.

## 15 December 2026 — Module 7

- **Tool and contribution.** Codex drafted the trace schema and ownership query, wired atomic finalization, and implemented redaction and access-boundary tests.
- **Ayush’s contribution.** Ayush approved the trace implementation and authorized testing and publication after verification.
- **Verification.** The Supabase-enabled suite passed 128 tests. The [gateway integration tests](tests/gateway.integration.test.js) verified ordered retries, cross-key isolation, and request finalization rollback after a trace write conflict.

## Modules 8 and 9

- **Tool and contribution.** Codex prepared a Render Blueprint, CI workflow, smoke command, and submission documentation. Ayush directed the two modules to be completed together and verified before publishing.
- **Verification.** The smoke command passed against an HTTP gateway connected to development Supabase with a stub provider. Its tests also checked credential-free cold-start probes, destination validation, and rejection of a used smoke key. Live Render verification remains pending.
- **Ownership evidence.** Ayush chose Render and Supabase, directed the switch from a Gemini-specific draft to a shared provider client, and configured the official Supabase CA after reviewing why certificate verification matters. The project records observed test results and keeps provider credentials outside GitHub.
