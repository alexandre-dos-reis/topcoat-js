// mini-topcoat : rendu serveur + réactivité (plugin.ts joue le rôle du macro Topcoat)
import { AsyncLocalStorage } from "node:async_hooks";

// 1. Vues : tout ce qui est interpolé est échappé, sauf le HTML déjà produit
/**
 * Marque une chaîne comme du HTML sûr, pour qu'elle ne soit pas échappée
 * une seconde fois. toString() renvoie la chaîne brute.
 */
export class Html {
  constructor(public s: string) {}
  toString() { return this.s; }
}

declare global {
  namespace JSX {
    type Element = unknown; // un composant peut renvoyer tout ce que render() accepte
    // shortcut: tout handler voit e.target comme un <input>, typer par balise si besoin.
    type Props = { [k: `on${string}`]: (e: Event & { target: HTMLInputElement }) => unknown; [k: string]: unknown };
    interface IntrinsicElements { [tag: string]: Props }
  }
}

/**
 * Fonction envoyée au navigateur, avec ce qu'y ajoute plugin.ts : vars, ses variables
 * capturées, et imports, les imports qu'elle utilise ({ local: [chemin, nom exporté] }).
 */
type ClientFn = Function & { vars?: Record<string, unknown>; imports?: Record<string, [string, string]> };
/** Contexte d'une requête, recréé à chaque page. */
export type Cx = { url: URL; cache: Map<unknown, Map<unknown, unknown>>; signals: Record<number, unknown>; modules: Set<string> };

/**
 * Convertit une valeur en texte et neutralise les caractères spéciaux HTML,
 * pour empêcher qu'une donnée soit interprétée comme des balises (XSS).
 */
const esc = (v: unknown) => Bun.escapeHTML(String(v));

/**
 * Transforme une valeur en HTML. Attend les promesses, laisse passer les Html,
 * assemble les tableaux (résolus en parallèle), ignore null, undefined et false,
 * et échappe tout le reste.
 */
async function render(v: unknown): Promise<string> {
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
export async function html(strings: readonly string[], ...values: unknown[]): Promise<Html> {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) {
    // attr=${fn} : la fonction devient une expression client (voir attr)
    const v = values[i], m = typeof v === "function" && out.match(/\s([\w-]+)=$/);
    out = (m ? out.slice(0, -m[0].length) + " " + attr(m[1], v as ClientFn) : out + (await render(v))) + strings[i + 1];
  }
  return new Html(out);
}

const VOID = /^(area|br|hr|img|input|link|meta)$/;
/**
 * Fabrique JSX (configurée dans plugin.ts) : <p a={1}>x</p> devient h("p", { a: 1 }, "x").
 * Un composant est appelé avec ses props et children. Comme dans html``, une
 * fonction en attribut devient une expression client.
 */
export function h(tag: string | ((props: any) => unknown), props: Record<string, unknown> | null, ...children: unknown[]): unknown {
  if (typeof tag === "function") return tag({ ...props, children });
  const attrs = Object.entries(props ?? {}).map(([k, v]) =>
    typeof v === "function" ? ` ${attr(k, v)}` : v === true ? ` ${k}` : v == null || v === false ? "" : ` ${k}="${esc(v)}"`);
  return html([`<${tag}${attrs.join("")}>`, VOID.test(tag) ? "" : `</${tag}>`], children);
}

// 2. Signaux et expressions client
const request = new AsyncLocalStorage<Cx>(); // le cx de la requête en cours, sans le passer partout
export interface Signal<T> { get(): T; set(v: T): void }
/**
 * Crée un signal (comme useState, mais lu avec get() et modifié avec set()).
 * Sa valeur initiale est écrite dans <body data-signals>. Capturé par un handler,
 * il est envoyé au navigateur sous la forme {"$signal": id} (voir toJSON).
 * Sur le serveur, get() renvoie la valeur initiale. À appeler pendant le rendu d'une page.
 */
export function signal<T>(init: T): Signal<T> {
  const signals = request.getStore()?.signals;
  if (!signals) throw new Error("signal() doit être appelé pendant le rendu d'une page");
  const id = Object.keys(signals).length;
  signals[id] = init;
  return {
    get: () => init,
    set: () => { throw new Error("set() n'est utilisable que dans le navigateur"); },
    toJSON: () => ({ $signal: id }),
  } as Signal<T>;
}

// La fonction est envoyée en texte au navigateur. Comme dans Topcoat, ses variables
// capturées (fn.vars, ajoutées par plugin.ts) sont figées en JSON au rendu.
// $ est fourni par runtime.ts : il retransforme les {"$signal": id} en signaux, et
// $.m contient les modules importés, chargés avant l'attachement des handlers.
function source(fn: ClientFn) {
  const vars = fn.vars ?? {}, imports = Object.entries(fn.imports ?? {});
  if (!fn.vars && !imports.length) return String(fn);
  const mods = imports.map(([local, [src, name]]) =>
    `${local}: $.m[${JSON.stringify(clientModule(src))}]${name === "*" ? "" : `[${JSON.stringify(name)}]`}`);
  return `(({${[...Object.keys(vars), ...imports.map(([l]) => l)]}}) => (${fn}))({ ...$(${JSON.stringify(vars)}), ${mods} })`;
}

// Modules importés par les handlers (librairie npm ou fichier *.client.ts, vérifié par
// plugin.ts) : compilés pour le navigateur avec leurs dépendances, à la demande.
const clientModules = new Map<string, string>(); // nom de fichier servi -> chemin du module
const bundles = new Map<string, Promise<string>>();
function clientModule(src: string) {
  const url = `/_client/${Bun.hash(src).toString(36)}.js`;
  clientModules.set(url.slice(9), src);
  request.getStore()?.modules.add(url);
  return url;
}
async function bundle(src: string) {
  const out = await Bun.build({ entrypoints: [src], target: "browser" });
  if (!out.success) throw new AggregateError(out.logs, `compilation de ${src} pour le navigateur échouée`);
  return out.outputs[0].text();
}
/** onClick={fn} attache un événement, tout autre attr={fn} lie l'attribut. */
const attr = (name: string, fn: ClientFn) =>
  /^on[A-Z]/.test(name) ? on(name.slice(2).toLowerCase(), fn) : bind(name, fn);
/**
 * Attache un gestionnaire d'événement côté navigateur. La fonction reçoit
 * l'événement. Elle n'est pas exécutée sur le serveur.
 * Le nom de l'événement n'est pas échappé : ne pas y mettre de donnée externe.
 */
export const on = (event: string, fn: ClientFn) => new Html(`data-on-${event}="${esc(source(fn))}"`);
/**
 * Lie un attribut à une fonction sans argument qui lit des signaux. Le navigateur la
 * réévalue à chaque changement. "text" remplace le texte de l'élément, et un
 * booléen ajoute ou retire l'attribut. Le nom de l'attribut n'est pas échappé.
 */
export const bind = (attr: string, fn: ClientFn) => new Html(`data-bind-${attr}="${esc(source(fn))}"`);

// 3. Shards : composants que le navigateur peut redemander au serveur
const shards = new Map<string, (args: any) => unknown>();
/**
 * Enregistre un composant sous un nom, pour que le navigateur puisse le redemander.
 * Renvoie un composant <X args={() => ...} initial={...} /> : il est d'abord rendu
 * avec initial, puis rechargé quand le résultat de args() change.
 */
export function shard<A>(name: string, component: (args: A) => unknown) {
  shards.set(name, component);
  return ({ args, initial }: { args: () => A; initial: A }) => html`<div data-shard="${name}"
    data-args="${source(args)}" data-last="${JSON.stringify(initial)}">${component(initial)}</div>`;
}

// 4. Mémoïsation par requête (cx est recréé à chaque requête)
/**
 * Met en cache le résultat de fn(key) le temps d'une requête (dans cx.cache).
 * Deux appels avec la même clé n'exécutent fn qu'une fois. Une promesse est
 * mise en cache telle quelle, y compris si elle échoue.
 * Les shards ne reçoivent pas de cx et ne peuvent donc pas l'utiliser.
 */
export const memoize = <K, V>(fn: (key: K) => V) => (cx: Cx, key: K): V => {
  if (!cx.cache.has(fn)) cx.cache.set(fn, new Map());
  const m = cx.cache.get(fn)!;
  if (!m.has(key)) m.set(key, fn(key));
  return m.get(key) as V;
};

// 5. Serveur
/**
 * Enveloppe le contenu d'une route dans un document HTML et charge runtime.ts.
 */
const page = (body: string, cx: Cx) => `<!doctype html><meta charset="utf-8">
<body data-signals="${esc(JSON.stringify(cx.signals))}" data-modules="${esc(JSON.stringify([...cx.modules]))}">${body}<script type="module" src="/runtime.js"></script></body>`;
/**
 * Crée une réponse HTTP au format HTML.
 */
const respond = (body: string) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });

/**
 * Démarre le serveur Bun. Sert runtime.ts (traduit en JS), les shards et les routes
 * fournies ({ chemin: (cx) => vue }). Tout autre chemin renvoie une 404.
 * Renvoie l'objet serveur de Bun.
 */
export async function serve(routes: Record<string, (cx: Cx) => unknown>, port = Number(Bun.env.PORT) || 3000) {
  const runtime = new Bun.Transpiler({ loader: "ts" }).transformSync(await Bun.file(import.meta.dir + "/runtime.ts").text());
  const handlers: Record<string, Response | ((req: Bun.BunRequest) => Promise<Response>)> = {
    "/runtime.js": new Response(runtime, {
      headers: { "content-type": "text/javascript; charset=utf-8" },
    }),
    /**
     * Rend à nouveau un shard avec les arguments reçus dans l'URL.
     * Renvoie seulement le fragment HTML, ou une 404 si le nom est inconnu.
     */
    /** Sert un module importé par un handler déjà rendu (compilé au premier appel). */
    "/_client/:file": async (req) => {
      const src = clientModules.get(req.params.file);
      if (!src) return new Response("Not found", { status: 404 });
      if (!bundles.has(src)) bundles.set(src, bundle(src));
      return new Response(await bundles.get(src)!, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    },
    "/_shard/:name": async (req) => {
      const component = shards.get(req.params.name);
      if (!component) return new Response("Not found", { status: 404 });
      // Entrée non fiable : un vrai framework la validerait ici
      const args = JSON.parse(new URL(req.url).searchParams.get("args")!);
      return respond(await render(component(args)));
    },
  };

  for (const [path, route] of Object.entries(routes)) {
    /**
     * Gère une page : crée un contexte neuf (URL, cache, signaux), puis rend la route.
     */
    handlers[path] = async (req) => {
      const cx: Cx = { url: new URL(req.url), cache: new Map(), signals: {}, modules: new Set() };
      return respond(page(await request.run(cx, () => render(route(cx))), cx));
    };
  }

  return Bun.serve({
    port,
    routes: handlers,
    fetch: () => new Response("Not found", { status: 404 }),
  });
}
