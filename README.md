# Prisma

Predictable infrastructure for unpredictable AI providers.

Prisma is an LLM gateway with virtual API keys, concurrency-safe request budgets, estimated spend, and owner-scoped provider traces.

**Live API** · `https://prisma-gateway.onrender.com` · [Check readiness](https://prisma-gateway.onrender.com/health)

## Try one request

In Bash, set `PRISMA_VIRTUAL_KEY` to the virtual key supplied privately. This sends one short request and prints the `X-Request-Id` header.

```bash
curl -i -sS https://prisma-gateway.onrender.com/v1/chat/completions \
  -H "Authorization: Bearer $PRISMA_VIRTUAL_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"prisma-default","messages":[{"role":"user","content":"Reply with just the word OK."}],"max_tokens":256}'
```

Use the same bearer token with `GET /v1/usage` to see estimated spend and the virtual key’s request budget. Use `GET /v1/requests/{id}` to inspect the attempt trace. When the key reaches its request limit, Prisma returns `429 budget_exhausted` with the limit and zero remaining requests. The blocked request never reaches Gemini.

## Review the implementation

- [Engineering decisions](backend/DECISIONS.md) covers request flow, concurrency, retry limits and trade-offs.
- [AI usage](backend/AI-LOG.md) records the development process and verification.
- [Local setup and API guide](backend/README.md) explains how to configure Gemini, issue a virtual key, and view live responses, usage, and traces in the responsive playground.
