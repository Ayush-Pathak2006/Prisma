# Prisma

Predictable infrastructure for unpredictable AI providers.

Prisma is a reliability-first LLM gateway under development. It authenticates chat requests with virtual keys, enforces request allowances in PostgreSQL, and records usage before returning a Gemini response.

```mermaid
flowchart LR
    Caller --> Auth["Express verifies virtual key"]
    Auth --> Admission["PostgreSQL reserves quota"]
    Admission --> Gemini["Gemini call with bounded retry"]
    Gemini --> Finalize["PostgreSQL saves usage and trace"]
    Finalize --> Reply["Prisma returns the reply"]
```

## Run locally

Run the following steps from `backend/`.

1. Install dependencies with `npm ci` on Node.js 24.
2. Copy `.env.example` to `.env`. In your Supabase development project, open **Connect** and choose **Session pooler**. Set `DATABASE_URL` to the resulting PostgreSQL URI with the database password URL-encoded. Keep connection options out of the URI.
3. In Supabase, open **Database Settings → SSL Configuration** and download the official CA certificate. Save it locally and set `DATABASE_CA_FILE` to the file path, for example `./prod-ca-2021.crt`. [Supabase SSL configuration](https://supabase.com/docs/guides/platform/ssl-enforcement#a-note-about-postgres-ssl-modes)
4. Run `npm start`, then request `http://localhost:3000/health`. The endpoint returns `200` when PostgreSQL answers and `503` when the readiness query fails.

Keep the database URI and password in your local `.env`. Use `npm.cmd` in Windows PowerShell if `npm` resolves to a blocked PowerShell script.

## Check the foundation

Run `npm run lint`, `npm run format:check`, and `npm test`. GitHub Actions runs these checks without external credentials. After `npm run db:setup` on the development database, set `PRISMA_TEST_SUPABASE=1` to include PostgreSQL integration tests. The latest local run passed **134 tests** with Supabase, including an HTTP smoke test with a stub provider. The separate live Gemini check passed in Module 6 with `PRISMA_TEST_GEMINI=1` and `PRISMA_TEST_SUPABASE=1`.

For the opt-in provider smoke check, add `GEMINI_API_KEY` to your local `.env` and run `npm run smoke:llm` from `backend/`. The default profile uses `gemini-3.5-flash-lite` and can be selected explicitly with `LLM_PROVIDER` and `LLM_MODEL`. The command makes one short text request and prints a summary with token counts.

## Manage virtual keys locally

1. Run `npm run db:setup` from `backend/` to apply all database migrations to the database in your local `.env`.
2. Generate an admin credential locally with `node -e "console.log('prisma_admin_' + require('node:crypto').randomBytes(32).toString('base64url'))"`. Save the output as `ADMIN_API_KEY` in your local `.env`, then start or restart the server.
3. Send the admin credential as `Authorization: Bearer <admin-key>`. Use `POST /admin/keys` with `{"label":"demo","requestLimit":5}` to issue a virtual key, and `PATCH /admin/keys/:id` with `{"revoked":true}` to revoke it. Save the issued key securely because it’s returned only at issuance.

The chat endpoint atomically enforces the request limit. In the PostgreSQL concurrency test, a key with five requests left admitted five of 20 attempts.

## Send a chat request

Set `GEMINI_API_KEY` in `.env`, restart Prisma, and set `PRISMA_VIRTUAL_KEY` locally to the key you issued above. Example for a Bash-compatible shell:

```bash
curl -sS http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer $PRISMA_VIRTUAL_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"prisma-default","messages":[{"role":"user","content":"Reply with just the word OK."}],"max_tokens":256}'
```

Prisma accepts non-streaming text messages with the roles `system`, `user`, and `assistant`. The model alias selects the server-configured upstream. The response includes `X-Request-Id` for the admitted request. A gateway budget rejection returns `429`; an upstream rate limit returns `503` with `upstream_rate_limit`.

## Check your usage

`GET /v1/usage` with a virtual key as the bearer token returns that key’s completed request count, token totals, and estimated USD subtotal. The subtotal includes only priced completions, and the response also reports the number of unpriced completions. Decimal amounts and token totals are strings to preserve precision. A token total is `null` if any completed request lacks that count.

The estimate uses standard Gemini 3.5 Flash-Lite list prices. It can differ from account billing, including when a timed-out attempt used tokens that were never reported.

## Inspect a request trace

Use `GET /v1/requests/:id` with the UUID from `X-Request-Id` and the same virtual key that sent the request. The trace includes request status, usage, and ordered provider attempt metadata. Missing requests and requests owned by another key return the same `404`. New traces are saved when the request is finalized, so in-flight requests and older rows can show an empty attempt list.

## Deploy and verify on Render

The public URL is pending deployment. The root [Render Blueprint](../render.yaml) builds from `backend/`, starts the Node service, and uses `/health` for its readiness check.

1. Run `npm run db:setup` with the Supabase database selected for the public demo. Keep destructive or fixture-based tests on the development database.
2. Open the [Render setup](https://render.com/deploy?repo=https://github.com/Ayush-Pathak2006/Prisma) and create the web service from the Blueprint. Supply `DATABASE_URL`, `GEMINI_API_KEY`, and a separately generated `ADMIN_API_KEY` in Render. Keep these values in Render’s environment settings.
3. In Render’s **Environment → Secret Files**, add the Supabase CA certificate as `prod-ca-2021.crt`. The Blueprint points to `/etc/secrets/prod-ca-2021.crt`. Save and redeploy after adding it, then check the assigned HTTPS URL at `/health`. Free Render services may take time to wake from idle. [Render secret files](https://render.com/docs/configure-environment-variables#secret-files) · [Free service behavior](https://render.com/docs/free#spinning-down-on-idle)
4. Issue a fresh virtual key with `requestLimit: 1` on the deployed service. From `backend/`, set `GATEWAY_BASE_URL` to the assigned HTTPS origin and `PRISMA_VIRTUAL_KEY` to that key in your local environment, then run `npm run smoke:gateway`. It checks readiness, missing-key rejection, one live completion, persisted usage, the owner’s trace, and budget exhaustion on the next request. It prints neither credentials nor reply text.

For a reviewer walkthrough, use a separate small-budget key and share it privately. Show one chat response and its `X-Request-Id`, read usage and the trace with the same key, then show that an exhausted key gets `429`. The example above works with the deployed origin as well as localhost.

See [DECISIONS.md](DECISIONS.md) for design choices and [AI-LOG.md](AI-LOG.md) for the record of AI use.
