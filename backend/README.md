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

Run `npm run lint`, `npm run format:check`, and `npm test`. To include the live Supabase check, set the `PRISMA_TEST_SUPABASE` environment variable to `1` before running `npm test` against your development database. The default suite passed 43 tests, with the live Supabase test skipped. The tests exercise the HTTP handler and the real database pool separately.

For the opt-in provider smoke check, add `GEMINI_API_KEY` to your local `.env` and run `npm run smoke:llm` from `backend/`. The default profile uses `gemini-3.5-flash-lite` and can be selected explicitly with `LLM_PROVIDER` and `LLM_MODEL`. The command makes one short text request and prints a summary with token counts.

See [DECISIONS.md](DECISIONS.md) for design choices and [AI-LOG.md](AI-LOG.md) for the record of AI use.
