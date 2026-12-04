import { test, expect, afterAll } from "bun:test";
import { server } from "./app.js";

afterAll(() => server.stop(true));
const get = (path) => fetch(new URL(path, server.url));

test("la page est rendue côté serveur", async () => {
  expect(await (await get("/")).text()).toContain("5 langages");
});

test("le shard filtre les résultats", async () => {
  const body = await (await get("/_shard/resultats?args=%22script%22")).text();
  expect(body).toContain("TypeScript");
  expect(body).not.toContain("Rust");
});

test("runtime et 404", async () => {
  expect((await get("/runtime.js")).headers.get("content-type")).toContain("javascript");
  expect((await get("/_shard/inconnu?args=1")).status).toBe(404);
});
