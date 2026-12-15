# Prisma engineering decisions

## Module 1 foundation

Prisma currently exposes a database readiness endpoint. It starts an Express service after validated configuration and reuses connections from a PostgreSQL pool. A readiness probe executes a small query through that pool and reports whether PostgreSQL responds.

- **Database connection.** Choose the Supabase Session pooler for IPv4 compatibility, with one small `pg` pool and verified TLS. Direct connections would depend on IPv6 availability or the Supabase IPv4 add-on. The Session pooler adds a proxy hop and requires configuring the Supabase CA for the verified development connection.
- **Readiness.** Keep the HTTP process available during a transient database failure and report `503` from `/health`. A process-only check would miss database outages. A database check at launch alone would miss outages after startup. The query per probe adds a small database round trip.

The [readiness tests](tests/health.test.js) verify HTTP behavior, and the [Supabase test](tests/supabase.integration.test.js) verifies the development database connection. Gateway authentication, budgeting, usage accounting, and fallback decisions will be recorded as those modules are built.

## Module 2 provider contract

Expose one internal `generate` operation and use the OpenAI-compatible chat format for the first provider. Compared with integrating Gemini’s native format directly, this shares text transport and error normalization across compatible profiles. The trade-off is a narrower API surface and provider-specific differences in optional usage fields. Missing counts remain unknown, and another wire format can use its own client behind the same contract.

Server-defined profiles pair the endpoint with the correct credential. Each client call makes one timed attempt so the future gateway can own the retry and fallback policy. Stub tests verified behavior with two configurations, including a fixture profile, and one live Gemini request succeeded.

## Module 3 virtual keys

Issue opaque keys with 256 bits of randomness and store a unique SHA-256 digest. An indexed digest lookup authenticates the key and checks revocation in one query. A self-contained token would still need a state check for immediate revocation, and recoverable encryption would introduce a decryption secret without a need to recover issued keys.

Use a separate admin credential for issuance and revocation. Return the raw virtual key once, mark that response as non-cacheable, and retain the revoked row for future usage attribution. New authentication checks reject the key after revocation. Admission also checks that the key is still active.

## Module 4 atomic admission

Use one conditional PostgreSQL update and an insert fed by its `RETURNING` rows. Reading the counter before a separate write permits competing callers to agree on stale capacity. An explicit row-locking transaction is also viable but requires more database round trips. The single statement commits the counter and request row together and releases its locks before provider work.

An admitted logical request consumes one unit, even if upstream work later fails. A storage failure during the admission insert rolls the counter back. A process or connection failure after PostgreSQL commits can still leave a charged admission before the provider is called. The [budget integration tests](tests/budget.integration.test.js) verified the last five slots, insert rollback, and revocation between authentication and admission on the development database.

## Module 5 usage and estimated spend

Finalize usage with a guarded update on the admitted request and its owning key. This avoids a separate event store and prevents a duplicate finalization from changing previously recorded usage. The chat path awaits this write before returning success.

Estimate cost from Gemini 3.5 Flash-Lite’s published standard USD token rates. Preserve provider-reported counts separately, using reported total minus input for the output-and-thinking estimate on this text-only path when the counts reconcile. If the cache count is absent, use the standard input rate. A missing required count or unpriced model stays unknown. PostgreSQL stores exact decimal estimates, and the usage endpoint returns the priced subtotal with coverage counts. This estimate does not account for an account’s tier or provider charges that were never reported. [Google pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

## Module 6 gateway and retries

Place all provider attempts under one logical admission. Prisma can make one same-provider retry after a brief randomized delay for a timeout, transport failure, or selected upstream 5xx. Rate or quota responses fail after the first attempt. A fail-fast policy would avoid duplicate upstream work, while this bounded retry can recover transient failures. An eight-second attempt limit and a 20-second admission/upstream window bound model work. The final PostgreSQL write has separate connection and query limits.

Return success only after usage is saved. Mark terminal provider failures as failed without refunding quota. If the provider returns output but saving it fails, return a service error without repeating upstream work. A timed-out attempt may still be billed by the provider, so known completion estimates are a subtotal. The protected HTTP path passed against Supabase with stubs and with one live Gemini call.

## Module 7 request traces

Write a bounded list of provider attempts together with request finalization. Writing each attempt before dispatch would preserve more evidence after a process crash, at the cost of additional database writes on every call. The chosen approach keeps provider I/O outside the database transaction and loses attempt details if Prisma crashes before finalization.

Trace reads constrain both the request ID and the authenticated key in SQL. A key cannot discover another key’s request by comparing the outcome with a missing UUID. The trace stores allowlisted timing, outcome, and provider metadata and excludes prompts, answers, headers, and raw provider errors.
