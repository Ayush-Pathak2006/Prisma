import { z } from "zod";

export const chatMessages = z
  .array(
    z.object({
      role: z.enum(["system", "user", "assistant"]),
      content: z
        .string()
        .min(1)
        .max(8_000)
        .refine((text) => text.trim() !== ""),
    }),
  )
  .min(1)
  .max(32);

export const maxOutputTokens = z.number().int().min(1).max(1_024).default(256);
