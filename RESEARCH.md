# Prisma research

## Module 1

- [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres#shared-pooler-session-mode) describes the IPv4-compatible Session pooler. We selected it for local development and verified it with a live read-only query.
- [Supabase SSL guidance](https://supabase.com/docs/guides/platform/ssl-enforcement#a-note-about-postgres-ssl-modes) explains certificate and hostname verification and where to get the CA. The initial live query failed certificate validation. It passed after configuring the official CA.
- [node-postgres pool reference](https://node-postgres.com/apis/pool) explains lazy connections, connection reuse, and idle client errors. It informed the shared pool and idle error listener. The live test exercises a query through this pool.
