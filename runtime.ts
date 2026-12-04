// Côté navigateur
const state: Record<string, unknown> = JSON.parse(document.body.dataset.signals!); // { id: valeur }
const effects: (() => void | Promise<void>)[] = [];
let scheduled = false;
const update = () => { scheduled = false; effects.forEach((f) => f()); };
const signal = (id: string) => ({
  get: () => state[id],
  set: (v: unknown) => {
    state[id] = v;
    if (!scheduled) { scheduled = true; queueMicrotask(update); }
  },
});
// Retransforme les {"$signal": id} capturés en signaux vivants
const $ = (v: unknown) => JSON.parse(JSON.stringify(v), (_, x) => (x?.$signal != null ? signal(x.$signal) : x));
// Modules importés par les handlers, chargés avant de les compiler : { url: module }
$.m = Object.fromEntries(await Promise.all(
  JSON.parse(document.body.dataset.modules!).map(async (url: string) => [url, await import(url)])));
const compile = (src: string) => new Function("$", `return (${src})`)($);

for (const el of document.querySelectorAll<HTMLElement>("*")) {
  for (const { name, value } of [...el.attributes]) {
    if (name.startsWith("data-on-")) {
      el.addEventListener(name.slice(8), compile(value));
    } else if (name.startsWith("data-bind-")) {
      const fn = compile(value), attr = name.slice(10);
      effects.push(() => {
        const v = fn();
        if (attr === "text") el.textContent = v;
        else if (typeof v === "boolean") el.toggleAttribute(attr, v);
        else el.setAttribute(attr, v);
      });
    }
  }
}

// Shards : on ne recharge que si les arguments ont changé.
// Limite : le HTML reçu n'est pas rendu réactif à son tour.
for (const el of document.querySelectorAll<HTMLElement>("[data-shard]")) {
  const args = compile(el.dataset.args!);
  let last = el.dataset.last, request = 0;
  effects.push(async () => {
    const next = JSON.stringify(args());
    if (next === last) return;
    last = next;
    const id = ++request;
    const res = await fetch(`/_shard/${el.dataset.shard}?args=${encodeURIComponent(next)}`);
    const body = await res.text();
    if (res.ok && id === request) el.innerHTML = body; // ignore les réponses périmées
  });
}
update();

export {}; // module : chargé avec <script type="module">
