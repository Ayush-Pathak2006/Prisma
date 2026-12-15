# Prisma AI usage

OpenAI Codex generated most of the implementation and tests, researched provider and database behavior, and helped draft the documentation. Ayush chose the deployment stack, configured credentials, requested code walkthroughs, and decided when to test and publish each module. Gemini 3.5 Flash-Lite served the live chat requests through Prisma.

## How Ayush checked the work

- **A misleading recommendation.** Codex initially asked for a second Supabase project for deployment. Ayush pointed out that Prisma already had a connected project and asked whether another was necessary. The existing project became the demo database. Future fixture-based integration tests need a separate test target so they cannot interfere with the live demo.
- **A change Ayush directed.** Codex proposed a Gemini-specific adapter. Ayush wanted the option to add other providers as credentials became available. He asked for a shared client and a walkthrough of how the provider factory binds each endpoint to its own server-side credential.
- **Learning from scratch.** Ayush learned how Supabase CA certificates and TLS verification work. He asked what a CA file does and whether to generate one locally, walked through the pool configuration with Codex, and downloaded the certificate from Supabase. The pool uses that certificate to verify the database server’s identity. The failed TLS check passed once he configured the CA path.
- **Checks on generated code.** Ayush asked for explanations of configuration validation and the database pool before authorizing tests. He kept provider credentials in local and Render settings. The budget test checked database admissions and actual stub calls under contention. A separate live test exercised the provider path, persisted usage and a rejected over-budget request.

## 15 December 2026 — Module 1

- **Tool and contribution.** Codex drafted the foundation, walked through the code, wrote the tests, and ran the local and live checks.
- **Ayush’s contribution.** Ayush approved the plan, asked about configuration validation, pooling, TLS, and shutdown, and configured the Supabase URI and CA locally.
- **AI correction.** Codex initially selected ESLint 9. npm reported that it was end-of-life, and Codex verified the support status and updated to ESLint 10 before verification.
- **Verification.** [Automated tests](tests/) checked input validation, readiness behavior, and redaction. The first live TLS check failed. The rerun with the configured CA passed, with 17 total tests passing.

## 15 December 2026 — Module 2

- **Tool and contribution.** Codex checked provider documentation, implemented the shared chat client and Gemini profile, and ran the stub tests and live smoke check.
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
- **Verification.** The Supabase regression run passed 134 tests. After Ayush deployed the gateway and configured its secrets, Codex ran the [smoke test](scripts/gateway-smoke.js) against the [live Prisma gateway](https://prisma-gateway.onrender.com/). A temporary key allowed one Gemini chat, usage and trace reads succeeded, and the next chat returned `429`. Codex then revoked the key.

## Browser interface

After the live backend check, Ayush requested a desktop and mobile interface. Codex (GPT-6) researched gateway interfaces and built a browser playground with usage and trace views. Ayush requested live data and rupee estimates, so Codex removed illustrative results and added a dated INR conversion. After reviewing API pricing, Ayush decided to use Gemini for the submission. The API enforces authentication, request limits and ownership of usage records and traces.
