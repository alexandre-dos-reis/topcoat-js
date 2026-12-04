// mini-topcoat : rendu serveur + réactivité sans étape de build

// 1. Vues : tout ce qui est interpolé est échappé, sauf le HTML déjà produit
class Html {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const esc = (v) => Bun.escapeHTML(String(v));

async function render(v) {
  v = await v; // les composants peuvent être async
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return (await Promise.all(v.map(render))).join("");
  return v == null || v === false ? "" : esc(v);
}

export async function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += (await render(values[i])) + strings[i + 1];
  return new Html(out);
}

// 2. Signaux et expressions client
export const signals = (init) =>
  new Html(`data-signals="${esc(JSON.stringify(init))}"`);

// La fonction est envoyée en texte au navigateur (Topcoat, lui, traduit le Rust en JS).
// Elle ne peut donc utiliser que son argument `s`, aucune variable du serveur.
export const on = (event, fn) => new Html(`data-on-${event}="${esc(fn)}"`);
export const bind = (attr, fn) => new Html(`data-bind-${attr}="${esc(fn)}"`);

// 3. Shards : composants que le navigateur peut redemander au serveur
const shards = new Map();
export function shard(name, component) {
  shards.set(name, component);
  return async (argsFn, initial) => html`<div data-shard="${name}"
    data-args="${String(argsFn)}" data-last="${JSON.stringify(initial)}">${component(initial)}</div>`;
}

// 4. Mémoïsation par requête (cx est recréé à chaque requête)
export const memoize = (fn) => (cx, key) => {
  if (!cx.cache.has(fn)) cx.cache.set(fn, new Map());
  const m = cx.cache.get(fn);
  if (!m.has(key)) m.set(key, fn(key));
  return m.get(key);
};

// 5. Serveur
const page = (body) => `<!doctype html><meta charset="utf-8">
<body>${body}<script src="/runtime.js"></script></body>`;
const respond = (body) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

export async function serve(routes, port = 3000) {
  const handlers = {
    "/runtime.js": new Response(await Bun.file(import.meta.dir + "/runtime.js").bytes(), {
      headers: { "content-type": "text/javascript; charset=utf-8" },
    }),
    "/_shard/:name": async (req) => {
      const component = shards.get(req.params.name);
      if (!component) return new Response("Not found", { status: 404 });
      // Entrée non fiable : un vrai framework la validerait ici
      const args = JSON.parse(new URL(req.url).searchParams.get("args"));
      return respond(await render(component(args)));
    },
  };

  for (const [path, route] of Object.entries(routes)) {
    handlers[path] = async (req) => {
      const cx = { url: new URL(req.url), cache: new Map() };
      return respond(page(await render(route(cx))));
    };
  }

  return Bun.serve({
    port,
    routes: handlers,
    fetch: () => new Response("Not found", { status: 404 }),
  });
}
