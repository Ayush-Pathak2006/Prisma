# Prisma engineering decisions

Prisma is an HTTP gateway that forwards text chat to Gemini after authenticating a virtual key and reserving one request from that key’s allowance. It saves usage and a redacted provider-attempt trace before returning success. Clients can retrieve their own usage and request traces. The [deployed gateway](https://prisma-gateway.onrender.com/) runs on Render with PostgreSQL on Supabase.

## Request lifecycle

1. The client sends `POST /v1/chat/completions` with a virtual key. Express checks the key’s digest and validates the input. Missing or inactive keys get `401`.
2. PostgreSQL charges one quota unit and records admission in one statement. An exhausted key gets `429` before Prisma contacts Gemini.
3. Once the statement commits, Prisma calls Gemini with the server’s provider credential. It may retry one eligible failure within its deadline.
4. Prisma saves the request outcome, token counts, cost estimate and provider attempts together. The client receives the reply with `X-Request-Id` and can use that ID to fetch the trace.

**Why enforce the budget at the gateway?** A caller controls its own code and can bypass a local check. Even cooperating clients can race when each sees the same remaining allowance. Every permitted provider request passes through Prisma, so Prisma can check and charge a shared allowance in one database write before work goes upstream.

## Five design decisions

### A small, non-streaming chat interface

Prisma exposes one internal `generate` operation and uses Gemini’s OpenAI-compatible chat format. A native client would expose more provider features. The shared text format keeps transport and error handling reusable across compatible profiles. Non-streaming means callers wait for the whole reply, but Prisma can retry and save usage before sending any response bytes.

Server-defined profiles pair the endpoint with the correct credential. Each client call makes one timed attempt so the gateway owns the retry policy. Stub tests verified behavior with two configurations, including a fixture profile, and one live Gemini request succeeded.

### Revocable virtual keys

Prisma issues opaque keys with 256 bits of randomness and stores a unique SHA-256 digest. An indexed digest lookup authenticates the key and checks revocation in one query. A self-contained token would still need a state check for immediate revocation. Storing only the digest means a lost key must be replaced.

Issuance and revocation require a separate admin credential. Prisma returns the raw virtual key once in a non-cacheable response and retains revoked rows for usage attribution. Admission checks the key again so revocation between authentication and admission takes effect.

### Atomic request budgets

A request cap is knowable before the call. A token or dollar cap would need a reservation for an unknown output length and reconciliation afterward. The trade-off is that a short answer and a long answer consume the same allowance even when they cost different amounts.

If two calls race for the last slot, the first update locks the key row and increments the counter. After it commits, PostgreSQL rechecks `used_requests < request_limit` for the waiting update. That update now matches zero rows, so it creates no request and the caller gets `429`. Reading the counter in a separate query would risk a stale decision. An explicit row-locking transaction would also work but require more round trips. [Admission SQL](src/modules/budget/repository.js)

If the admission insert fails, PostgreSQL rolls back the counter. Once committed, an admission consumes one unit even if the provider later fails. In the [concurrency test](tests/budget.integration.test.js), 20 simultaneous calls competed for five slots. Five reached the stub provider and 15 were rejected.

### Synchronous usage and trace storage

Prisma waits for a guarded update on the admitted request and its owning key before returning success. An asynchronous queue could reduce response latency but would need durable delivery and would delay visibility of spend. The synchronous design adds a database round trip and makes success depend on the final write. Duplicate finalization cannot change recorded usage.

For Gemini 3.5 Flash-Lite, the [estimator](src/modules/usage/pricing.js) uses USD rates per million tokens of $0.30 for uncached input, $0.03 for cached input and $2.50 for output including thinking. It subtracts input from total tokens to count thinking once. Missing cache counts default to the standard input rate. Missing or inconsistent required counts and unpriced models yield an unknown estimate. PostgreSQL stores exact decimal estimates. The usage endpoint reports the priced subtotal and the number of unpriced completions. Actual charges can differ by billing tier or include attempts whose usage never reached Prisma. [Google pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

Prisma saves bounded attempt metadata in the same transaction. Writing each attempt before dispatch would preserve more evidence after a crash at the cost of extra writes. Trace reads filter by request ID and authenticated key. Missing and foreign requests both return `404`. The trace excludes prompts, answers, headers and raw provider errors.

### One same-provider retry

Both attempts share one admission. After a timeout, network failure or upstream `500`, `502`, `503` or `504`, Prisma waits 100–250 ms and retries once if time remains. Each attempt gets up to 18 seconds within a 42-second window starting before admission. The longer window gives slow completions more time and can delay a terminal response when Gemini is unresponsive. Upstream rate limits return `503 upstream_rate_limit` immediately because repeating the call could worsen throttling. A failed final database write returns `503 usage_unavailable` without repeating the provider call. [Retry policy](src/modules/gateway/service.js)

**Least certain decision.** One retry can recover a transient failure with the existing credential. Failing fast would reduce load during a provider outage and avoid repeating work that may already have been billed after a timeout. The attempt cap limits this risk, but the right policy depends on how often the second attempt succeeds and what it costs.

## Deliberate cuts and limitations

- Gemini is the configured provider. Cross-provider fallback is deferred. It would need a tested secondary credential, a policy for when to switch, and a shared deadline for both providers.
- Response caching would require retaining sensitive content or derived cache keys and defining how cache hits affect quotas. Prisma forwards repeated prompts as new requests.
- A crash between admission and finalization can leave a consumed quota unit and an unfinished request. Prisma avoids replaying an ambiguous write because the original may already have committed.

With one more week, the priorities would be reconciliation for stale admissions, concurrency tests across two gateway instances, a second provider trial and alerts for elevated failure rates and missing cost data.

## Deployment evidence

Render connects to the Supabase Session pooler over verified TLS through a small `pg` pool. This supports IPv4 at the cost of a proxy hop. Each readiness probe runs a database query and returns `503` if PostgreSQL is unavailable. [Readiness tests](tests/health.test.js)

On 15 December 2026, the [live smoke test](scripts/gateway-smoke.js) checked readiness, rejected anonymous chat with `401`, completed one Gemini chat in one attempt, and matched token counts to the stored trace. Usage reported one completion. A second chat returned `429 budget_exhausted`. The temporary key was revoked.
