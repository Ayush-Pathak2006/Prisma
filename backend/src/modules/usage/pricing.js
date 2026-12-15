const nanosPerDollar = 1_000_000_000n;

// Standard paid USD list prices per token, in billionths of a dollar.
// https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite
const prices = new Map([
  [
    "gemini:gemini-3.5-flash-lite",
    { input: 300n, cachedInput: 30n, output: 2_500n },
  ],
]);

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function estimateCostUsd({ provider, model, usage }) {
  const price = prices.get(`${provider}:${model}`);
  const { inputTokens, totalTokens, outputTokens, reasoningTokens } = usage;
  if (!price || !validCount(inputTokens) || !validCount(totalTokens))
    return null;

  // Gemini's text-only total includes thinking. Subtract input once so we
  // don't add reasoning again if the reported output already includes it.
  const billableOutput = totalTokens - inputTokens;
  const cachedInput = usage.cachedInputTokens ?? 0;
  if (
    !validCount(billableOutput) ||
    !validCount(cachedInput) ||
    cachedInput > inputTokens ||
    (outputTokens ?? 0) > billableOutput ||
    (reasoningTokens ?? 0) > billableOutput
  ) {
    return null;
  }
  if (
    outputTokens != null &&
    reasoningTokens != null &&
    billableOutput !== outputTokens &&
    billableOutput - outputTokens !== reasoningTokens
  ) {
    return null;
  }

  // If the cache split is missing, estimate all input at the standard rate.
  const nanos =
    BigInt(inputTokens - cachedInput) * price.input +
    BigInt(cachedInput) * price.cachedInput +
    BigInt(billableOutput) * price.output;
  const whole = nanos / nanosPerDollar;
  const fraction = (nanos % nanosPerDollar).toString().padStart(9, "0");
  return `${whole}.${fraction}`;
}
