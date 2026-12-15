import express from "express";
import { z } from "zod";
import { requireVirtualKey } from "../keys/auth.js";
import { chatMessages, maxOutputTokens } from "../providers/chat-request.js";
import { GatewayError } from "./service.js";

const chatBody = z.strictObject({
  model: z.literal("prisma-default"),
  messages: chatMessages,
  max_tokens: maxOutputTokens,
  stream: z.literal(false).optional(),
});

function sendError(
  response,
  { status, code, message, requestId, requestBudget },
) {
  if (requestId) response.set("X-Request-Id", requestId);
  if (status === 401) response.set("WWW-Authenticate", "Bearer");
  const type =
    {
      401: "authentication_error",
      429: "rate_limit_error",
    }[status] ?? (status >= 500 ? "server_error" : "invalid_request_error");
  return response.status(status).json({
    error: {
      message,
      type,
      code,
      ...(requestBudget && { requestBudget }),
    },
  });
}

function completionBody(request, result) {
  const usage = result.usage ?? {};
  const reported = Object.fromEntries(
    Object.entries({
      prompt_tokens: usage.inputTokens,
      completion_tokens: usage.outputTokens,
      total_tokens: usage.totalTokens,
    }).filter(([, value]) => value != null),
  );

  return {
    id: `chatcmpl-${request.id}`,
    object: "chat.completion",
    created: Math.floor(new Date(request.createdAt).getTime() / 1_000),
    model: result.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: result.text },
        finish_reason: result.finishReason ?? null,
      },
    ],
    ...(Object.keys(reported).length > 0 ? { usage: reported } : {}),
  };
}

export function createGatewayRouter({ keyRepository, service }) {
  const router = express.Router();
  const authenticate = requireVirtualKey(
    keyRepository,
    (response, status, code) =>
      sendError(response, {
        status,
        code,
        message:
          status === 401
            ? "A valid virtual API key is required."
            : "Key verification is unavailable.",
      }),
  );

  router.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    return next();
  });

  router.post(
    "/",
    authenticate,
    express.json({ limit: "64kb" }),
    async (request, response) => {
      const parsed = chatBody.safeParse(request.body);
      if (!parsed.success) {
        return sendError(
          response,
          new GatewayError(
            400,
            "invalid_request",
            "Expected model prisma-default and text messages, with optional max_tokens and stream=false.",
          ),
        );
      }

      const completion = await service.complete({
        apiKeyId: request.virtualKey.id,
        messages: parsed.data.messages,
        maxOutputTokens: parsed.data.max_tokens,
      });
      return response
        .set("X-Request-Id", completion.request.id)
        .status(200)
        .json(completionBody(completion.request, completion.result));
    },
  );

  router.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof GatewayError) {
      if (error.code !== "budget_exhausted") return sendError(response, error);
      const limit = request.virtualKey.requestLimit;
      return sendError(response, {
        status: error.status,
        code: error.code,
        message: `Prisma blocked this request because this virtual key has reached its limit of ${limit} ${limit === 1 ? "request" : "requests"}. No call was sent to the model provider.`,
        requestBudget: { limit, used: limit, remaining: 0 },
      });
    }
    if (error.type === "entity.parse.failed") {
      return sendError(
        response,
        new GatewayError(
          400,
          "invalid_json",
          "Expected a valid JSON request body.",
        ),
      );
    }
    if (error.type === "entity.too.large") {
      return sendError(
        response,
        new GatewayError(
          413,
          "body_too_large",
          "The request body exceeds the size limit.",
        ),
      );
    }
    if (error.status === 415) {
      return sendError(
        response,
        new GatewayError(
          415,
          "unsupported_body_format",
          "The request body format is unsupported.",
        ),
      );
    }
    return sendError(
      response,
      new GatewayError(
        500,
        "internal_error",
        "The request could not be completed.",
      ),
    );
  });

  return router;
}
