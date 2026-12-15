import { randomUUID } from "node:crypto";
import { z } from "zod";

const admissionInput = z.strictObject({
  apiKeyId: z.uuid(),
  requestedModel: z.string().trim().min(1).max(128),
});

export function createBudgetService(repository) {
  return {
    // The caller supplies the ID from virtual-key authentication.
    async admit(input) {
      const parsed = admissionInput.safeParse(input);
      if (!parsed.success) {
        throw new TypeError(
          "Expected an authenticated key ID and a valid model.",
        );
      }

      const request = await repository.reserve({
        ...parsed.data,
        requestId: randomUUID(),
      });

      if (request) {
        return { outcome: "admitted", request };
      }

      // A fresh read classifies the denial. Only reserve can grant admission.
      const active = await repository.isActive(parsed.data.apiKeyId);
      return { outcome: active ? "exhausted" : "inactive" };
    },
  };
}
