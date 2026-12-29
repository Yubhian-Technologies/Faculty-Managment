// Import this FIRST in a script that needs the app's TypeScript (see tsAliasHooks.mjs), then `await import()` the .ts file.
import { register } from "node:module";

register("./tsAliasHooks.mjs", import.meta.url);
