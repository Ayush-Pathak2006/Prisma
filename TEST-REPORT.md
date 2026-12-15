# Prisma test report

## Module 1 on 15 December 2026

Environment was Windows PowerShell, Node.js 24.13.0, npm 11.6.2, and Vitest 4.1.12.

| Check | Command | Observed result |
| --- | --- | --- |
| Environment validation and HTTP readiness | `npm.cmd test` | 16 passed. The live Supabase test was skipped by default. |
| ESLint | `npm.cmd run lint` | Passed. |
| Formatting | `npm.cmd run format:check` | Passed. |
| Full suite with live Supabase | Opt-in command below | 17 passed across 3 files, with no failures or skips. The live query returned `{ ready: 1 }` through the configured pool. |

The offline tests cover configuration defaults, invalid fields, credential-safe errors, readiness response codes and headers, and recovery after a simulated timeout. The live test verifies certificate validation, database authentication, and query execution against the development database. The tests exercise the HTTP handler and the real pool separately. Exact timeout timing and the server shutdown sequence remain unverified.

The first sandboxed live run returned `EACCES`. With network access, the TLS handshake initially failed with `SELF_SIGNED_CERT_IN_CHAIN`. The full rerun passed after Ayush configured the Supabase CA, with certificate verification enabled.

Run the live check on the development project after configuring the official CA certificate. In a temporary PowerShell session, run:

```powershell
$env:PRISMA_TEST_SUPABASE = '1'
npm.cmd test
```
