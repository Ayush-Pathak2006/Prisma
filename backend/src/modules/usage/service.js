import { z } from "zod";
import { attemptList } from "../traces/attempts.js";
import { estimateCostUsd } from "./pricing.js";

const id = z.uuid();
const tokenCount = z.number().int().nonnegative().nullable().default(null);
const reportedUsage = z.object({
  inputTokens: tokenCount,
  outputTokens: tokenCount,
  totalTokens: tokenCount,
  cachedInputTokens: tokenCount,
  reasoningTokens: tokenCount,
});
const completionInput = z.object({
  apiKeyId: id,
  requestId: id,
  provider: z.string().trim().min(1).max(64),
  model: z.string().trim().min(1).max(128),
  usage: z.preprocess((value) => value ?? {}, reportedUsage),
  attempts: attemptList.optional(),
});
const failureInput = z.object({
  apiKeyId: id,
  requestId: id,
  attempts: attemptList.optional(),
});

export function createUsageService(repository) {
  return {
    async recordSuccess(input) {
      const parsed = completionInput.safeParse(input);
      if (!parsed.success) {
        throw new TypeError(
          "Expected valid request ownership and provider usage metadata.",
        );
      }

      const saved = await repository.markSucceeded({
        ...parsed.data,
        estimatedCostUsd: estimateCostUsd(parsed.data),
      });
      if (!saved) {
        throw new Error("Usage could not be saved for the admitted request.");
      }
      return saved;
    },

    async recordFailure(input) {
      const parsed = failureInput.safeParse(input);
      if (!parsed.success) {
        throw new TypeError("Expected valid request ownership.");
      }
      if (!(await repository.markFailed(parsed.data))) {
        throw new Error("Failure could not be saved for the admitted request.");
      }
    },

    async getSummary(apiKeyId) {
      if (!id.safeParse(apiKeyId).success) {
        throw new TypeError("Expected an authenticated key ID.");
      }

      const { inputTokens, outputTokens, totalTokens, ...amounts } =
        await repository.summarize(apiKeyId);
      return {
        ...amounts,
        currency: "USD",
        tokens: {
          input: inputTokens,
          output: outputTokens,
          total: totalTokens,
        },
      };
    },
  };
}
