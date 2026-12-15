import request from "supertest";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";

it("serves the playground and assets from the gateway origin", async () => {
  const app = createApp({ checkDatabase: async () => {} });
  const page = await request(app)
    .get("/")
    .expect(200)
    .expect("Content-Type", /html/);
  expect(page.headers["content-security-policy"]).toContain(
    "default-src 'self'",
  );
  expect(page.headers["content-security-policy"]).toContain(
    "frame-ancestors 'none'",
  );
  expect(page.text).toContain('src="/app.js"');
  await request(app)
    .get("/app.js")
    .expect(200)
    .expect("Content-Type", /javascript/);
  await request(app)
    .get("/styles.css")
    .expect(200)
    .expect("Content-Type", /css/);
  await request(app).get("/health").expect(200, { status: "ok" });
});

it.each(["/.env", "/src/server.js", "/package.json", "/v1/unknown"])(
  "keeps private files and unknown routes inaccessible at %s",
  async (path) => {
    const app = createApp({ checkDatabase: async () => {} });
    await request(app).get(path).expect(404);
  },
);
