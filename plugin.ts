// Équivalent du macro Topcoat : au chargement d'un fichier, chaque fonction passée
// en attribut (html`<a onClick=${fn}>` ou <a onClick={fn}>) reçoit fn.vars, les
// variables qu'elle capture, pour que framework.ts les envoie en JSON au navigateur,
// et fn.imports, les imports qu'elle utilise, que le navigateur chargera.
import { parse } from "acorn";
import { simple } from "acorn-walk";
import { dirname } from "node:path";

const tsconfig = { compilerOptions: { jsx: "react", jsxFactory: "h" } } as const;
const scan = (node: any) => {
  const used = new Set<string>(), declared = new Set<string>();
  simple(node, { Identifier: (n: any) => used.add(n.name), VariablePattern: (n: any) => declared.add(n.name) } as any);
  return { used, declared };
};
const isFn = (n: any) => /^(Arrow)?FunctionExpression$/.test(n?.type);

Bun.plugin({
  name: "captures",
  setup(build) {
    build.onLoad({ filter: /\.[jt]sx?$/ }, async ({ path }) => {
      let src = await Bun.file(path).text();
      const loader = path.split(".").pop() as "js" | "jsx" | "ts" | "tsx";
      src = new Bun.Transpiler({ loader, tsconfig }).transformSync(src); // vers du JS pur pour acorn
      const ast = parse(src, { ecmaVersion: "latest", sourceType: "module" });
      const fns: any[] = [];
      simple(ast, {
        TaggedTemplateExpression: (n: any) => n.tag.name === "html" && n.quasi.expressions.forEach((e: any, i: number) =>
          isFn(e) && /\s[\w-]+=$/.test(n.quasi.quasis[i].value.raw) && fns.push(e)),
        CallExpression: (n: any) => n.callee.name === "h" && n.arguments[1]?.properties?.forEach((p: any) => isFn(p.value) && fns.push(p.value)),
      });
      // Capturée = utilisée dans la fonction, déclarée dans le fichier mais pas dans la fonction.
      // Les globales du navigateur (document, Math…) ne sont donc jamais capturées.
      // shortcut: ignore le masquage de portée (même nom déclaré dedans et dehors), passer à une vraie analyse de portée si besoin.
      const inFile = scan(ast).declared;
      // Imports du fichier : nom local -> [chemin résolu, nom exporté ("*" pour import * as)]
      const imported = new Map<string, [string, string]>();
      for (const d of ast.body as any[]) if (d.type === "ImportDeclaration") for (const sp of d.specifiers)
        imported.set(sp.local.name, [d.source.value, sp.imported?.name ?? (sp.type === "ImportDefaultSpecifier" ? "default" : "*")]);
      for (const fn of fns.sort((a, b) => b.start - a.start)) {
        const { used, declared } = scan(fn);
        const free = [...used].filter((n) => !declared.has(n));
        const vars = free.filter((n) => inFile.has(n));
        const imports = free.filter((n) => imported.has(n)).map((n) => {
          const [from, name] = imported.get(n)!;
          const file = Bun.resolveSync(from, dirname(path));
          // Un fichier local part dans le navigateur : seulement s'il est marqué comme tel
          if (/^[./]/.test(from) && !/\.client\.[jt]sx?$/.test(file))
            throw new Error(`${path} : un handler utilise ${n}, importé de "${from}". Seuls les librairies npm et les fichiers *.client.ts peuvent être envoyés au navigateur.`);
          return `${n}: ${JSON.stringify([file, name])}`;
        });
        if (vars.length || imports.length)
          src = `${src.slice(0, fn.start)}Object.assign(${src.slice(fn.start, fn.end)}, { vars: { ${vars} }, imports: { ${imports} } })${src.slice(fn.end)}`;
      }
      return { contents: src, loader: "js" };
    });
  },
});
