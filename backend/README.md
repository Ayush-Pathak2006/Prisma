# Prisma

Predictable infrastructure for unpredictable AI providers.

Prisma is a reliability-first LLM gateway under development. The current foundation includes an Express readiness endpoint, a PostgreSQL connection pool, and a reusable text chat client verified against Gemini.

## Run locally

Run the following steps from `backend/`.

1. Install dependencies with `npm ci` on Node.js 24.
2. Copy `.env.example` to `.env`. In your Supabase development project, open **Connect** and choose **Session pooler**. Set `DATABASE_URL` to the resulting PostgreSQL URI with the database password URL-encoded. Keep connection options out of the URI.
3. In Supabase, open **Database Settings → SSL Configuration** and download the official CA certificate. Save it locally and set `DATABASE_CA_FILE` to the file path, for example `./prod-ca-2021.crt`. [Supabase SSL configuration](https://supabase.com/docs/guides/platform/ssl-enforcement#a-note-about-postgres-ssl-modes)
4. Run `npm start`, then request `http://localhost:3000/health`. The endpoint returns `200` when PostgreSQL answers and `503` when the readiness query fails.

Keep the database URI and password in your local `.env`. Use `npm.cmd` in Windows PowerShell if `npm` resolves to a blocked PowerShell script.

## Check the foundation

Run `npm run lint`, `npm run format:check`, and `npm test`. For the full suite, first run `npm run db:setup` on the development database, then set `PRISMA_TEST_SUPABASE=1` before running `npm test`. All 94 tests passed with Supabase enabled. The key and usage lifecycle tests roll back their changes. The budget tests use committed fixture keys and remove their rows afterward.

For the opt-in provider smoke check, add `GEMINI_API_KEY` to your local `.env` and run `npm run smoke:llm` from `backend/`. The default profile uses `gemini-3.5-flash-lite` and can be selected explicitly with `LLM_PROVIDER` and `LLM_MODEL`. The command makes one short text request and prints a summary with token counts.

## Manage virtual keys locally

1. Run `npm run db:setup` from `backend/` to apply the key, admission, and usage migrations to the database in your local `.env`.
2. Generate an admin credential locally with `node -e "console.log('prisma_admin_' + require('node:crypto').randomBytes(32).toString('base64url'))"`. Save the output as `ADMIN_API_KEY` in your local `.env`, then start or restart the server.
3. Send the admin credential as `Authorization: Bearer <admin-key>`. Use `POST /admin/keys` with `{"label":"demo","requestLimit":5}` to issue a virtual key, and `PATCH /admin/keys/:id` with `{"revoked":true}` to revoke it. Save the issued key securely because it’s returned only at issuance.

The budget service atomically enforces the request limit. In the PostgreSQL concurrency test, a key with five requests left admitted five of 20 attempts. The public chat endpoint will use this service in Module 6.

## Check your usage

`GET /v1/usage` with a virtual key as the bearer token returns that key’s completed request count, token totals, and estimated USD subtotal. The subtotal includes only priced completions, and the response also reports the number of unpriced completions. Decimal amounts and token totals are strings to preserve precision. A token total is `null` if any completed request lacks that count.

The estimate uses standard Gemini 3.5 Flash-Lite list prices. It can differ from account billing. Until the chat endpoint is wired in Module 6, the integration test verifies usage with controlled completion data.

See [DECISIONS.md](DECISIONS.md) for design choices and [AI-LOG.md](AI-LOG.md) for the record of AI use.
