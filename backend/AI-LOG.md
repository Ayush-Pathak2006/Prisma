# How I used AI on Prisma

I used OpenAI Codex to plan the work, research unfamiliar parts, draft most of the code and tests, and help document the result. I chose Supabase and Render, configured the credentials, and decided when a change was ready to push. Gemini 3.5 Flash-Lite was the model Prisma called during live tests.

## How we worked

1. **Plan.** We started each module by discussing what it needed to do, where it fit in the request flow, what could fail, and how we would check it. For the provider integration, Codex suggested starting with a Gemini-specific adapter. I asked for a shared client so we could add another provider later. We verified Gemini first and kept it as the sole configured provider for the submission.
2. **Build and walk through the code.** Codex drafted the implementation and explained it in chunks. I asked how environment validation and the database pool work, where the provider credential is used, and when Prisma checks the request allowance. The walkthroughs helped me trace a request from the virtual key check through the Gemini call and the final usage write. I configured the real credentials in my local environment and on Render.
3. **Test the behavior.** I wanted to see whether two callers could both take the last slot. With five slots left and 20 concurrent requests against real PostgreSQL, exactly five reached the stub provider and 15 got `429`. We also ran a separate live Gemini smoke test on Render that checked the reply, saved usage, the request trace, and budget exhaustion on the next call. [Concurrency test](tests/budget.integration.test.js) · [Live smoke test](scripts/gateway-smoke.js)
4. **Review and push.** After testing, we checked the changed files and scanned the staged content for credentials. I authorized the pushes and checked the deployment separately. For the playground, I asked for live data and rupee estimates, and we checked the actual browser flow on desktop and mobile.

## What I learned along the way

I learned how CA certificates work by asking whether I needed to create one myself. We walked through how `pg` uses the certificate to verify Supabase’s identity. I downloaded the CA from Supabase, configured the file path and reran the TLS check successfully.

During deployment planning, Codex suggested creating a second Supabase project for the demo. I asked why the project I had already connected couldn’t serve that purpose. We used the existing project for the demo and agreed to keep future fixture-based integration tests on a separate database.
