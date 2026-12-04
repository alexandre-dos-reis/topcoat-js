import { html, signals, on, bind, shard, memoize, serve } from "./framework.js";

const langages = ["JavaScript", "TypeScript", "Rust", "Elixir", "Ruby"]; // fausse base de données
const compter = memoize(async () => langages.length);

const Resultats = shard("resultats", async (q) => {
  const trouves = langages.filter((l) => l.toLowerCase().includes(String(q).toLowerCase()));
  return html`<ul>${trouves.map((l) => html`<li>${l}</li>`)}</ul>`;
});

const server = await serve({
  "/": async (cx) => html`
    <main ${signals({ ouvert: false, q: "" })}>
      <h1>${compter(cx, "tous")} langages</h1>

      <button ${on("click", (s) => (s.ouvert = !s.ouvert))}>C'est quoi ?</button>
      <p hidden ${bind("hidden", (s) => !s.ouvert)}>Un mini Topcoat.</p>

      <input placeholder="Chercher" ${on("input", (s, e) => (s.q = e.target.value))}>
      ${Resultats((s) => s.q, "")}
    </main>`,
});
console.log(String(server.url));
export { server };
