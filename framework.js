// mini-topcoat : rendu serveur + réactivité sans étape de build

// 1. Vues : tout ce qui est interpolé est échappé, sauf le HTML déjà produit
/**
 * Marque une chaîne comme du HTML sûr, pour qu'elle ne soit pas échappée
 * une seconde fois. toString() renvoie la chaîne brute.
 */
class Html {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
/**
 * Convertit une valeur en texte et neutralise les caractères spéciaux HTML,
 * pour empêcher qu'une donnée soit interprétée comme des balises (XSS).
 */
const esc = (v) => Bun.escapeHTML(String(v));

/**
 * Transforme une valeur en HTML. Attend les promesses, laisse passer les Html,
 * assemble les tableaux (résolus en parallèle), ignore null, undefined et false,
 * et échappe tout le reste.
 */
async function render(v) {
  v = await v; // les composants peuvent être async
  if (v instanceof Html) return v.s;
  if (Array.isArray(v)) return (await Promise.all(v.map(render))).join("");
  return v == null || v === false ? "" : esc(v);
}

/**
 * Template tag pour écrire les vues : html`<p>${valeur}</p>`.
 * Les valeurs interpolées passent par render(), l'une après l'autre.
 * Renvoie une promesse d'objet Html, ce qui permet d'imbriquer les composants.
 */
export async function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += (await render(values[i])) + strings[i + 1];
  return new Html(out);
}

// 2. Signaux et expressions client
/**
 * Déclare l'état réactif d'une zone de la page. L'état initial est écrit en JSON
 * dans l'attribut data-signals, que runtime.js lit dans le navigateur.
 */
export const signals = (init) =>
  new Html(`data-signals="${esc(JSON.stringify(init))}"`);

// La fonction est envoyée en texte au navigateur (Topcoat, lui, traduit le Rust en JS).
// Elle ne peut donc utiliser que son argument `s`, aucune variable du serveur.
/**
 * Attache un gestionnaire d'événement côté navigateur. La fonction reçoit
 * les signaux (s) et l'événement. Elle n'est pas exécutée sur le serveur.
 * Le nom de l'événement n'est pas échappé : ne pas y mettre de donnée externe.
 */
export const on = (event, fn) => new Html(`data-on-${event}="${esc(fn)}"`);
/**
 * Lie un attribut à une expression qui dépend des signaux. Le navigateur la
 * réévalue à chaque changement. "text" remplace le texte de l'élément, et un
 * booléen ajoute ou retire l'attribut. Le nom de l'attribut n'est pas échappé.
 */
export const bind = (attr, fn) => new Html(`data-bind-${attr}="${esc(fn)}"`);

// 3. Shards : composants que le navigateur peut redemander au serveur
const shards = new Map();
/**
 * Enregistre un composant sous un nom, pour que le navigateur puisse le redemander.
 * Renvoie une fonction (argsFn, initial) : le composant est d'abord rendu avec
 * initial, puis rechargé quand le résultat de argsFn(s) change.
 */
export function shard(name, component) {
  shards.set(name, component);
  return async (argsFn, initial) => html`<div data-shard="${name}"
    data-args="${String(argsFn)}" data-last="${JSON.stringify(initial)}">${component(initial)}</div>`;
}

// 4. Mémoïsation par requête (cx est recréé à chaque requête)
/**
 * Met en cache le résultat de fn(key) le temps d'une requête (dans cx.cache).
 * Deux appels avec la même clé n'exécutent fn qu'une fois. Une promesse est
 * mise en cache telle quelle, y compris si elle échoue.
 * Les shards ne reçoivent pas de cx et ne peuvent donc pas l'utiliser.
 */
export const memoize = (fn) => (cx, key) => {
  if (!cx.cache.has(fn)) cx.cache.set(fn, new Map());
  const m = cx.cache.get(fn);
  if (!m.has(key)) m.set(key, fn(key));
  return m.get(key);
};

// 5. Serveur
/**
 * Enveloppe le contenu d'une route dans un document HTML et charge runtime.js.
 */
const page = (body) => `<!doctype html><meta charset="utf-8">
<body>${body}<script src="/runtime.js"></script></body>`;
/**
 * Crée une réponse HTTP au format HTML.
 */
const respond = (body) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

/**
 * Démarre le serveur Bun. Sert runtime.js, les shards et les routes fournies
 * ({ chemin: (cx) => vue }). Tout autre chemin renvoie une 404.
 * Renvoie l'objet serveur de Bun.
 */
export async function serve(routes, port = 3000) {
  const handlers = {
    "/runtime.js": new Response(await Bun.file(import.meta.dir + "/runtime.js").bytes(), {
      headers: { "content-type": "text/javascript; charset=utf-8" },
    }),
    /**
     * Rend à nouveau un shard avec les arguments reçus dans l'URL.
     * Renvoie seulement le fragment HTML, ou une 404 si le nom est inconnu.
     */
    "/_shard/:name": async (req) => {
      const component = shards.get(req.params.name);
      if (!component) return new Response("Not found", { status: 404 });
      // Entrée non fiable : un vrai framework la validerait ici
      const args = JSON.parse(new URL(req.url).searchParams.get("args"));
      return respond(await render(component(args)));
    },
  };

  for (const [path, route] of Object.entries(routes)) {
    /**
     * Gère une page : crée un contexte neuf (URL et cache), puis rend la route.
     */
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
