// Côté navigateur
const compile = (src) => new Function(`return (${src})`)();

for (const root of document.querySelectorAll("[data-signals]")) {
  const state = JSON.parse(root.dataset.signals);
  const effects = [];
  let scheduled = false;
  const update = () => { scheduled = false; effects.forEach((f) => f()); };
  const s = new Proxy(state, {
    set(target, key, value) {
      target[key] = value;
      if (!scheduled) { scheduled = true; queueMicrotask(update); }
      return true;
    },
  });

  for (const el of [root, ...root.querySelectorAll("*")]) {
    for (const { name, value } of [...el.attributes]) {
      if (name.startsWith("data-on-")) {
        const fn = compile(value);
        el.addEventListener(name.slice(8), (e) => fn(s, e));
      } else if (name.startsWith("data-bind-")) {
        const fn = compile(value), attr = name.slice(10);
        effects.push(() => {
          const v = fn(s);
          if (attr === "text") el.textContent = v;
          else if (typeof v === "boolean") el.toggleAttribute(attr, v);
          else el.setAttribute(attr, v);
        });
      }
    }
  }

  // Shards : on ne recharge que si les arguments ont changé.
  // Limite : le HTML reçu n'est pas rendu réactif à son tour.
  for (const el of root.querySelectorAll("[data-shard]")) {
    const args = compile(el.dataset.args);
    let last = el.dataset.last, request = 0;
    effects.push(async () => {
      const next = JSON.stringify(args(s));
      if (next === last) return;
      last = next;
      const id = ++request;
      const res = await fetch(`/_shard/${el.dataset.shard}?args=${encodeURIComponent(next)}`);
      const body = await res.text();
      if (res.ok && id === request) el.innerHTML = body; // ignore les réponses périmées
    });
  }
  update();
}
