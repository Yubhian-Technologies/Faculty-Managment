// Module-resolution hooks that let a plain `node` script import the app's own TypeScript, so a script uses the very same
// functions as the app (nothing re-implemented, nothing to drift):
//   "@/lib/x"  ->  src/lib/x.ts          (the app's path alias)
//   "./x"      ->  ./x.ts                (a relative import written without an extension, from a .ts file)
// Node (24) strips the types itself; this only fixes where an import points. Used through scripts/lib/tsAlias.mjs.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");

function tsFile(base) {
  for (const candidate of [`${base}.ts`, join(base, "index.ts")]) if (existsSync(candidate)) return candidate;
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const file = tsFile(join(SRC, specifier.slice(2)));
    if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
  } else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.endsWith(".ts") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    const file = tsFile(join(dirname(fileURLToPath(context.parentURL)), specifier));
    if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
