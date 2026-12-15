import process from "node:process";
import { runGatewaySmoke, SmokeError } from "./gateway-smoke.js";

try {
  const summary = await runGatewaySmoke({
    baseUrl: process.env.GATEWAY_BASE_URL,
    apiKey: process.env.PRISMA_VIRTUAL_KEY,
  });
  process.stdout.write(`${JSON.stringify(summary)}\n`);
} catch (error) {
  const message =
    error instanceof SmokeError ? error.message : "Gateway smoke check failed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
