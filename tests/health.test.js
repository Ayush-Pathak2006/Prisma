import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";

describe("GET /health", () => {
  it("checks the database and returns an uncached 200 when ready", async () => {
    const checkDatabase = vi.fn().mockResolvedValue(undefined);
    const app = createApp({ checkDatabase });

    const response = await request(app).get("/health");

    expect(checkDatabase).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });

  it("returns a generic 503 when the database check rejects", async () => {
    const fakeSecret = "fake-test-credential";
    const checkDatabase = vi
      .fn()
      .mockRejectedValue(new Error(`Connection failed with ${fakeSecret}`));
    const app = createApp({ checkDatabase });

    const response = await request(app).get("/health");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "unavailable" });
    expect(response.text).not.toContain(fakeSecret);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("returns 503 for a simulated timeout and recovers on the next probe", async () => {
    const checkDatabase = vi
      .fn()
      .mockRejectedValueOnce(new Error("Query read timeout"))
      .mockResolvedValueOnce(undefined);
    const app = createApp({ checkDatabase });

    await request(app).get("/health").expect(503);
    await request(app).get("/health").expect(200);
    expect(checkDatabase).toHaveBeenCalledTimes(2);
  });
});
