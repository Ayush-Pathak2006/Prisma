import process from "node:process";
import { providerAttemptTimeoutMs } from "../src/modules/gateway/service.js";
import { createProvider } from "../src/modules/providers/index.js";
import { ProviderError } from "../src/modules/providers/provider-error.js";

try {
  const client = createProvider(process.env, {
    timeoutMs: providerAttemptTimeoutMs,
  });
  const result = await client.generate({
    messages: [{ role: "user", content: "Reply with just the word OK." }],
    maxOutputTokens: 256,
  });
  process.stdout.write(
    `${JSON.stringify({
      status: "ok",
      provider: result.provider,
      replyLength: result.text.length,
      usage: result.usage,
    })}\n`,
  );
} catch (error) {
  const failure =
    error instanceof ProviderError
      ? { code: error.code, status: error.status, message: error.message }
      : { code: "unexpected_error", message: "LLM smoke check failed." };
  process.stderr.write(`${JSON.stringify(failure)}\n`);
  process.exitCode = 1;
}
