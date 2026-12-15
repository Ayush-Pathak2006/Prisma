import { describe, expect, it, vi } from "vitest";
import { createBudgetService } from "../src/modules/budget/service.js";

const apiKeyId = "1b874753-ed22-455b-84cb-72ca15585b63";
const requestedModel = "fixture-model";
const input = { apiKeyId, requestedModel };

describe("budget admission service", () => {
  it("returns the stored admission and does not run a second lookup on success", async () => {
    const repository = {
      reserve: vi.fn(async (reservation) => ({
        id: reservation.requestId,
        apiKeyId: reservation.apiKeyId,
        requestedModel: reservation.requestedModel,
        status: "admitted",
      })),
      isActive: vi.fn(),
    };

    const result = await createBudgetService(repository).admit(input);

    expect(result).toEqual({
      outcome: "admitted",
      request: { id: expect.any(String), ...input, status: "admitted" },
    });
    expect(repository.reserve).toHaveBeenCalledExactlyOnceWith({
      ...input,
      requestId: result.request.id,
    });
    expect(repository.isActive).not.toHaveBeenCalled();
  });

  it.each([
    [true, "exhausted"],
    [false, "inactive"],
  ])(
    "classifies a denied reservation with active=%s as %s",
    async (active, outcome) => {
      const repository = {
        reserve: vi.fn().mockResolvedValue(null),
        isActive: vi.fn().mockResolvedValue(active),
      };

      await expect(
        createBudgetService(repository).admit(input),
      ).resolves.toEqual({ outcome });
      expect(repository.isActive).toHaveBeenCalledExactlyOnceWith(apiKeyId);
    },
  );

  it.each([
    { ...input, apiKeyId: "not-a-uuid" },
    { ...input, requestedModel: " " },
    { ...input, requestedModel: "x".repeat(129) },
  ])(
    "rejects invalid admission inputs without touching storage",
    async (invalid) => {
      const repository = { reserve: vi.fn(), isActive: vi.fn() };

      await expect(
        createBudgetService(repository).admit(invalid),
      ).rejects.toThrow(TypeError);
      expect(repository.reserve).not.toHaveBeenCalled();
      expect(repository.isActive).not.toHaveBeenCalled();
    },
  );

  it("propagates a failed write without retrying or classifying it as exhaustion", async () => {
    const failure = new Error("database write failed");
    const repository = {
      reserve: vi.fn().mockRejectedValue(failure),
      isActive: vi.fn(),
    };

    await expect(createBudgetService(repository).admit(input)).rejects.toBe(
      failure,
    );
    expect(repository.reserve).toHaveBeenCalledTimes(1);
    expect(repository.isActive).not.toHaveBeenCalled();
  });
});
