# Prisma development instructions

Prisma is a reliability-first LLM gateway. The GitHub repository is `Ayush-Pathak2006/Prisma`, the npm package is `prisma-llm-gateway`, and the tagline is “Predictable infrastructure for unpredictable AI providers.”

## Work one module at a time

Read `PLAN.md` at the start of each session. Inspect files relevant to the current module and preserve unrelated changes. Flag unusually complex reasoning so Ayush can choose whether to increase the reasoning effort.

1. Plan the scope, request-lifecycle role, files, alternatives, trade-offs, acceptance criteria, and tests. Wait for Ayush's approval before implementing.
2. Implement only the approved module. Explain how the code runs, why the design was chosen, and how failures are handled. Ask three to five interview-style questions and wait for Ayush to confirm understanding before implementing and running the agreed tests.
3. Run the tests and report the commands, actual results, and verification gaps. Explain fixes before rerunning affected tests. Update the relevant documentation and wait for approval to commit.
4. Review the diff for secrets and unrelated changes. Commit after approval and push when authorized. Wait for explicit authorization before starting the next module.

## Implementation and verification

- Use JavaScript ES modules on Node.js LTS, Express, and PostgreSQL via the `pg` client with parameterized SQL. Prisma ORM is out of scope. Keep one deployable service and separate app construction from server startup.
- Keep controllers thin, business logic in services, SQL in repositories, and provider details in adapters. Use the agreed tooling and add dependencies or abstractions only for concrete needs.
- Keep credentials server-side and out of the repository, logs, and errors. Store only virtual key hashes and reveal raw virtual keys only at issuance. Avoid storing prompts or completions. Scope usage and traces to the authenticated key.
- Reject invalid, unauthorized, and exhausted requests before contacting providers. Admit requests atomically, spend one quota unit per logical request, and close the database transaction before the provider call.
- Bound provider attempts to two with explicit failure classification and deadlines. Persist usage before returning success and represent unknown usage or cost explicitly.
- Verify concurrency against real PostgreSQL and simulate provider failures with controlled stubs. Keep test and production data separate. Report evidence and limitations without inventing research findings, test results, or Ayush's personal reflections.
- Keep `PLAN.md` and this file concise. Update relevant sections of `README.md`, `DECISIONS.md`, `AI-LOG.md`, `RESEARCH.md`, and `TEST-REPORT.md`, and record significant engineering events in `ai.log` as development progresses.
