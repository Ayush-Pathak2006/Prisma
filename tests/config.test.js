import { describe, expect, it } from "vitest";
import { loadEnv } from "../src/config/env.js";

const databaseUrl =
  "postgresql://test_user:test%40password@db.example.test:5432/test_db";

describe("loadEnv", () => {
  it("defaults the port and accepts a percent-encoded password", () => {
    expect(loadEnv({ DATABASE_URL: databaseUrl })).toEqual({
      PORT: 3000,
      DATABASE_URL: databaseUrl,
    });
  });

  it("converts the port to a number and trims the optional CA path", () => {
    expect(
      loadEnv({
        PORT: "10000",
        DATABASE_URL: databaseUrl,
        DATABASE_CA_FILE: " ./supabase-ca.pem ",
      }),
    ).toEqual({
      PORT: 10000,
      DATABASE_URL: databaseUrl,
      DATABASE_CA_FILE: "./supabase-ca.pem",
    });
  });

  it.each(["", "0", "65536", "1.5", "1e3"])(
    "rejects invalid PORT %j",
    (port) => {
      expect(() => loadEnv({ PORT: port, DATABASE_URL: databaseUrl })).toThrow(
        "Invalid configuration: PORT.",
      );
    },
  );

  it.each([
    ["missing URL", undefined],
    ["HTTPS project URL", "https://project.example.test"],
    ["missing password", "postgresql://test_user@db.example.test/test_db"],
    [
      "malformed password escape",
      "postgresql://test_user:test%ZZ@db.example.test/test_db",
    ],
    ["URL options", `${databaseUrl}?sslmode=require`],
  ])("rejects %s without echoing the value", (_scenario, DATABASE_URL) => {
    expect(() => loadEnv({ DATABASE_URL })).toThrow(
      /^Invalid configuration: DATABASE_URL\. See \.env\.example\.$/,
    );
  });

  it("rejects an explicitly blank CA path", () => {
    expect(() =>
      loadEnv({ DATABASE_URL: databaseUrl, DATABASE_CA_FILE: " " }),
    ).toThrow("Invalid configuration: DATABASE_CA_FILE.");
  });
});
