import { test, expect, afterAll } from "bun:test";
import { server } from "./app";
import { h } from "./framework";
import { parse } from "acorn";
import { tmpdir } from "node:os";

afterAll(() => server.stop(true));
const get = (path: string) => fetch(new URL(path, server.url));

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

test("onClick={e => ...} en TSX, avec capture d'un signal et d'une variable serveur", async () => {
  const body = await (await get("/")).text();
  const attr = (name: string) => body.match(new RegExp(`${name}="([^"]*)"`))![1]
    .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
  expect(JSON.parse(attr("data-signals"))).toEqual({ 0: "", 1: 0, 2: false }); // q et n (Page), puis ouvert (Aide)
  // Compile comme runtime.js, avec un $ qui remplace les signaux par des espions
  const state: Record<string, unknown> = {};
  const $ = (v: unknown) => JSON.parse(JSON.stringify(v), (_, x) => (x?.$signal != null ? { set: (v: unknown) => (state[x.$signal] = v) } : x));
  const compile = (src: string) => new Function("$", `return (${src})`)($);
  compile(attr("data-on-input"))({ target: { value: "ru" } });
  expect(state).toEqual({ 0: "ru" });
  expect(compile(attr("data-bind-text"))()).toBe("Un mini Topcoat.");
});

test("un handler peut utiliser un fichier *.client.ts, compilé pour le navigateur", async () => {
  const body = await (await get("/")).text();
  const [url] = JSON.parse(body.match(/data-modules="([^"]*)"/)![1].replace(/&quot;/g, '"'));
  expect(body).toContain(`$.m[&quot;${url}&quot;][&quot;formater&quot;]`);
  expect(await (await get(url)).text()).toContain("toLocaleString");
  expect((await get("/_client/inconnu.js")).status).toBe(404);
});

test("un handler peut utiliser une librairie npm", async () => {
  const out = String(await h("button", { onClick: () => parse("1", { ecmaVersion: "latest" }) }));
  const url = out.match(/\$\.m\[&quot;(\/_client\/[^&]+)&quot;\]\[&quot;parse&quot;\]/)![1];
  const js = await (await get(url)).text();
  expect(js).toContain("ecmaVersion"); // le code d'acorn, compilé pour le navigateur
  expect(js).toContain("export");
});

test("un handler ne peut pas importer un fichier serveur", async () => {
  const file = `${tmpdir()}/topcoat-fixture.tsx`;
  await Bun.write(`${tmpdir()}/secret.ts`, "export const motDePasse = () => 'x';");
  await Bun.write(file, `import { h } from "${import.meta.dir}/framework";
import { motDePasse } from "./secret";
export const v = <b onClick={() => motDePasse()} />;`);
  await expect(import(file)).rejects.toThrow("*.client.ts");
});
