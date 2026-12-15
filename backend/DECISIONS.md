# Prisma engineering decisions

## Module 1 foundation

Prisma currently exposes a database readiness endpoint. It starts an Express service after validated configuration and reuses connections from a PostgreSQL pool. A readiness probe executes a small query through that pool and reports whether PostgreSQL responds.

- **Database connection.** Choose the Supabase Session pooler for IPv4 compatibility, with one small `pg` pool and verified TLS. Direct connections would depend on IPv6 availability or the Supabase IPv4 add-on. The Session pooler adds a proxy hop and requires configuring the Supabase CA for the verified development connection.
- **Readiness.** Keep the HTTP process available during a transient database failure and report `503` from `/health`. A process-only check would miss database outages. A database check at launch alone would miss outages after startup. The query per probe adds a small database round trip.

The [readiness tests](tests/health.test.js) verify HTTP behavior, and the [Supabase test](tests/supabase.integration.test.js) verifies the development database connection. Gateway authentication, budgeting, usage accounting, and fallback decisions will be recorded as those modules are built.
