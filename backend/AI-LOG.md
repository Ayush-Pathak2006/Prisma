# Prisma AI usage

## 15 December 2026 — Module 1

- **Tool and contribution.** Codex drafted the foundation, walked through the code, wrote the tests, and ran the local and live checks.
- **Ayush’s contribution.** Ayush approved the plan, asked about configuration validation, pooling, TLS, and shutdown, and configured the Supabase URI and CA locally.
- **AI correction.** Codex initially selected ESLint 9. npm reported that it was end-of-life, and Codex verified the support status and updated to ESLint 10 before verification.
- **Verification.** Automated tests checked input validation, readiness behavior, and redaction. The first live TLS check failed. The rerun with the configured CA passed, with 17 total tests passing. See [TEST-REPORT.md](TEST-REPORT.md).
- **Personal reflections.** Ayush’s own example of overriding an AI suggestion and what he learned are pending his input.
