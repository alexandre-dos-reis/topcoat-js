import { h, signal, shard, memoize, serve, type Cx } from "./framework";
import { Aide } from "./Aide";
import { formater } from "./format.client"; // utilisable dans un handler : fichier *.client.ts

const langages = ["JavaScript", "TypeScript", "Rust", "Elixir", "Ruby"]; // fausse base de données
const compter = memoize(async () => langages.length);

const Resultats = shard("resultats", async (q) => {
  const trouves = langages.filter((l) => l.toLowerCase().includes(String(q).toLowerCase()));
  return <ul>{trouves.map((l) => <li>{l}</li>)}</ul>;
});

const Page = ({ cx }: { cx: Cx }) => {
  const q = signal("");
  const n = signal(0);
  return (
    <main>
      <h1>{compter(cx, "tous")} langages</h1>
      <Aide />
      <button onClick={() => n.set(n.get() + 1)} text={() => formater(n.get())}></button>
      <input placeholder="Chercher" onInput={(e) => q.set(e.target.value)} />
      <Resultats args={() => q.get()} initial="" />
    </main>
  );
};

const server = await serve({ "/": (cx) => <Page cx={cx} /> });
console.log(String(server.url));
export { server };
