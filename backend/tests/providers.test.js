import { describe, expect, it, vi } from "vitest";
import { createProvider } from "../src/modules/providers/index.js";
import { createChatClient } from "../src/modules/providers/openai-compatible.js";
import { ProviderError } from "../src/modules/providers/provider-error.js";

const request = { messages: [{ role: "user", content: "Say OK." }] };
const fakeKey = "fixture-key-never-use-in-production";
const fixtureProfile = {
  provider: "fixture",
  endpoint: "https://llm.example.test/v1/chat/completions",
  model: "fixture-model",
  apiKey: fakeKey,
};

function completed(overrides = {}) {
  return globalThis.Response.json({
    choices: [{ message: { content: "OK" }, finish_reason: "stop" }],
    ...overrides,
  });
}

function waitForAbort(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
    } else {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    }
  });
}

describe("createProvider", () => {
  it("uses the Gemini profile and default model when only the key is configured", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(completed());
    const client = createProvider({ GEMINI_API_KEY: fakeKey }, { fetchImpl });

    await expect(client.generate(request)).resolves.toMatchObject({
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: `Bearer ${fakeKey}`,
        }),
        redirect: "error",
      }),
    );
  });

  it("uses the server's model override", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(completed());
    const client = createProvider(
      {
        LLM_PROVIDER: "gemini",
        LLM_MODEL: "configured-model",
        GEMINI_API_KEY: fakeKey,
      },
      { fetchImpl },
    );

    await client.generate(request);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).model).toBe(
      "configured-model",
    );
  });

  it("requires the selected profile's credentials", () => {
    expect(() => createProvider({ GEMINI_API_KEY: " " })).toThrow(
      "GEMINI_API_KEY is required for this provider.",
    );
  });

  it.each(["grok", "toString"])(
    "rejects unregistered provider %s",
    (provider) => {
      const fetchImpl = vi.fn();
      expect(() =>
        createProvider(
          { LLM_PROVIDER: provider, GEMINI_API_KEY: fakeKey },
          { fetchImpl },
        ),
      ).toThrow("LLM_PROVIDER selects an unsupported provider.");
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );
});

describe("the shared chat client", () => {
  it("uses a different compatible profile and returns normalized usage", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      completed({
        model: "reported-model",
        usage: {
          prompt_tokens: 16,
          completion_tokens: 4,
          total_tokens: 20,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens_details: { reasoning_tokens: 2 },
        },
      }),
    );
    const client = createChatClient(fixtureProfile, { fetchImpl });

    await expect(
      client.generate({ ...request, maxOutputTokens: 48 }),
    ).resolves.toEqual({
      provider: "fixture",
      model: "reported-model",
      text: "OK",
      finishReason: "stop",
      usage: {
        inputTokens: 16,
        outputTokens: 4,
        totalTokens: 20,
        cachedInputTokens: 0,
        reasoningTokens: 2,
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [endpoint, options] = fetchImpl.mock.calls[0];
    expect(endpoint).toBe(fixtureProfile.endpoint);
    expect(JSON.parse(options.body)).toEqual({
      model: fixtureProfile.model,
      messages: request.messages,
      stream: false,
      max_tokens: 48,
    });
  });

  it("preserves missing or invalid token counts as unknown", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      completed({
        usage: { prompt_tokens: -5, completion_tokens: "4", total_tokens: 0 },
      }),
    );

    const response = await createChatClient(fixtureProfile, {
      fetchImpl,
    }).generate(request);

    expect(response.usage).toEqual({
      inputTokens: null,
      outputTokens: null,
      totalTokens: 0,
      cachedInputTokens: null,
      reasoningTokens: null,
    });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).max_tokens).toBe(256);
  });

  it.each([
    ["no messages", { messages: [] }],
    ["unsupported role", { messages: [{ role: "tool", content: "Hello" }] }],
    ["blank message", { messages: [{ role: "user", content: " " }] }],
    ["excessive output limit", { ...request, maxOutputTokens: 1_025 }],
  ])("rejects %s before calling the upstream", async (_scenario, input) => {
    const fetchImpl = vi.fn();
    const client = createChatClient(fixtureProfile, { fetchImpl });

    await expect(client.generate(input)).rejects.toMatchObject({
      code: "invalid_request",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [400, "invalid_request"],
    [401, "authentication"],
    [402, "configuration"],
    [403, "authentication"],
    [404, "configuration"],
    [408, "timeout"],
    [422, "invalid_request"],
    [429, "rate_limit"],
    [503, "unavailable"],
    [504, "timeout"],
    [418, "upstream_error"],
  ])("normalizes HTTP %s to %s without retrying", async (status, code) => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        new globalThis.Response("upstream detail", { status }),
      );
    const client = createChatClient(fixtureProfile, { fetchImpl });

    await expect(client.generate(request)).rejects.toMatchObject({
      code,
      status,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps upstream body and transport error details out of errors", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new globalThis.Response(fakeKey, { status: 401 }))
      .mockRejectedValueOnce(new Error(fakeKey));
    const client = createChatClient(fixtureProfile, { fetchImpl });

    await expect(client.generate(request)).rejects.toStrictEqual(
      new ProviderError("authentication", "Provider denied access.", 401),
    );
    await expect(client.generate(request)).rejects.toStrictEqual(
      new ProviderError("network", "Provider connection failed."),
    );
  });

  it("classifies a blocked completion", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      completed({
        choices: [
          { message: { content: null }, finish_reason: "content_filter" },
        ],
      }),
    );

    await expect(
      createChatClient(fixtureProfile, { fetchImpl }).generate(request),
    ).rejects.toMatchObject({ code: "content_blocked" });
  });

  it("rejects invalid JSON and completions that have no text", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new globalThis.Response("{broken"))
      .mockResolvedValueOnce(completed({ choices: [] }));
    const client = createChatClient(fixtureProfile, { fetchImpl });

    await expect(client.generate(request)).rejects.toMatchObject({
      code: "invalid_response",
    });
    await expect(client.generate(request)).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it.each(["before headers", "while reading the body"])(
    "aborts %s when the deadline expires",
    async (phase) => {
      const fetchImpl = vi.fn((_url, { signal }) =>
        phase === "before headers"
          ? waitForAbort(signal)
          : Promise.resolve({ ok: true, json: () => waitForAbort(signal) }),
      );
      const client = createChatClient(fixtureProfile, {
        fetchImpl,
        timeoutMs: 20,
      });

      await expect(client.generate(request)).rejects.toMatchObject({
        code: "timeout",
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    },
  );
});
