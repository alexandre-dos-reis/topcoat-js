# topcoat-js

Une version miniature de [Topcoat](https://github.com/tokio-rs/topcoat) en JavaScript avec Bun, pour comprendre son fonctionnement.

```sh
bun start
bun test
```

- `framework.ts` : vues (JSX via `h`, ou template `html`), signaux, shards, mémoïsation, serveur
- `runtime.ts` : réactivité dans le navigateur (traduit en JS au démarrage) et chargement des modules importés par les handlers
- `plugin.ts` : détecte les variables capturées par les handlers (le rôle du macro Topcoat)
- `format.client.ts` : fonction utilisée dans un handler. Un handler peut importer une librairie npm ou un fichier `*.client.ts`, rien d'autre (erreur au chargement)
- `app.tsx`, `Aide.tsx` : exemple à la React, `const q = signal("")` puis `onInput={(e) => q.set(e.target.value)}`

Outil d'apprentissage, pas destiné à la production.
