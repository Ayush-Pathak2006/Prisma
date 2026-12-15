import { createChatClient } from "./openai-compatible.js";
import { ProviderError } from "./provider-error.js";

// Only server-defined profiles can choose a destination for provider credentials.
const profiles = {
  gemini: {
    endpoint:
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    defaultModel: "gemini-3.5-flash-lite",
    apiKeyVariable: "GEMINI_API_KEY",
  },
};

export function createProvider(env, options) {
  const provider = env.LLM_PROVIDER?.trim() || "gemini";
  if (!Object.hasOwn(profiles, provider)) {
    throw new ProviderError(
      "configuration",
      "LLM_PROVIDER selects an unsupported provider.",
    );
  }

  const profile = profiles[provider];
  const apiKey = env[profile.apiKeyVariable]?.trim();
  if (!apiKey) {
    throw new ProviderError(
      "configuration",
      `${profile.apiKeyVariable} is required for this provider.`,
    );
  }

  const model = env.LLM_MODEL?.trim() || profile.defaultModel;
  if (model.length > 128) {
    throw new ProviderError(
      "configuration",
      "LLM_MODEL must be at most 128 characters.",
    );
  }
  return createChatClient(
    { provider, endpoint: profile.endpoint, model, apiKey },
    options,
  );
}
