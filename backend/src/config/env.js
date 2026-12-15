import { URL } from "node:url";
import { z } from "zod";
import { adminKeyPattern } from "../modules/keys/credentials.js";

function isDatabaseUrl(value) {
  try {
    // pg decodes escaped credentials. Reject malformed escapes before startup.
    decodeURI(value);
  } catch {
    return false;
  }

  const url = URL.parse(value);
  return Boolean(
    url &&
    ["postgres:", "postgresql:"].includes(url.protocol) &&
    url.hostname &&
    url.username &&
    url.password &&
    url.pathname.length > 1 &&
    url.port !== "0" &&
    !url.search &&
    !url.hash,
  );
}

const envSchema = z.object({
  PORT: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .default(3000),
  DATABASE_URL: z.string().refine(isDatabaseUrl),
  DATABASE_CA_FILE: z.string().trim().min(1).optional(),
  ADMIN_API_KEY: z.preprocess(
    (value) => (typeof value === "string" && !value.trim() ? undefined : value),
    z.string().trim().regex(adminKeyPattern).optional(),
  ),
});

export function loadEnv(env) {
  const result = envSchema.safeParse(env);

  if (!result.success) {
    // Report field names only because the input may contain credentials.
    const fields = result.error.issues.map((issue) => issue.path.join("."));
    throw new Error(
      `Invalid configuration: ${fields.join(", ")}. See .env.example.`,
    );
  }

  return result.data;
}
