/**
 * Loads a knowledge graph of the Student Permission module into Neo4j: its files and functions and how they use each
 * other, API routes and the screens that call them, the request lifecycle, approval stages, permission types, Firestore
 * collections, tests, design rules and known bugs. It reads the SOURCE CODE only - never the database, so no student data.
 *
 *   npx tsx scripts/student-permission-graph.mts                          -> DRY RUN (counts, sends nothing)
 *   npx tsx --env-file=<aura credentials file> scripts/student-permission-graph.mts --apply
 *   options: --root=<repository to read>   (default: the current folder)
 *
 * Needs NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, NEO4J_DATABASE. Every node carries the label SPGraph; a load replaces
 * the SPGraph nodes and nothing else. Uses Neo4j's HTTP Query API, so no driver is installed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const apply = process.argv.includes("--apply");
const root = path.resolve(process.argv.find((a) => a.startsWith("--root="))?.slice(7) ?? ".");

type Props = Record<string, string | number | boolean | string[]>;
const nodes = new Map<string, { label: string; props: Props }>();
const rels = new Map<string, { type: string; from: string; to: string; props: Props }>();
const node = (label: string, id: string, props: Props = {}) => {
  const key = `${label}:${id}`;
  nodes.set(key, { label, props: { name: id, ...nodes.get(key)?.props, ...props } });
  return key;
};
const rel = (from: string, type: string, to: string, props: Props = {}) => {
  rels.set(`${from}|${type}|${to}|${props.action ?? ""}`, { type, from, to, props });
};

// ── files ────────────────────────────────────────────────────────────────────

const tracked = execFileSync("git", ["ls-files", "src", "functions/src"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 })
  .split("\n").filter((f) => /\.tsx?$/.test(f) && existsSync(path.join(root, f)));
const isTest = (f: string) => /\.(test|spec)\.tsx?$/.test(f);
const isCore = (f: string) => /studentPermission|student-permission|student\/permissions\/|permission-escalation|^src\/lib\/approvals\//.test(f) || f.startsWith("src/lib/studentAttendance/onDuty");
const layerOf = (f: string) =>
  isTest(f) ? "test" : f.startsWith("src/app/api/") ? "api" : /\/page\.tsx$/.test(f) ? "page" : f.startsWith("src/components/") ? "component"
    : f.startsWith("src/lib/approvals/") ? "approval-engine" : f.startsWith("src/lib/studentAttendance/") ? "attendance" : "domain";
const text = new Map(tracked.map((f) => [f, readFileSync(path.join(root, f), "utf8")]));

const resolve = (from: string, spec: string): string | undefined => {
  if (!spec.startsWith("@/") && !spec.startsWith(".")) return undefined;
  const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : path.posix.join(path.posix.dirname(from), spec);
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base].find((c) => text.has(c));
};

interface Parsed { source: ts.SourceFile; imports: Map<string, { file: string; name: string }>; targets: Set<string> }
const parse = (f: string): Parsed => {
  const source = ts.createSourceFile(f, text.get(f)!, ts.ScriptTarget.Latest, true);
  const imports = new Map<string, { file: string; name: string }>();
  const targets = new Set<string>();
  for (const st of source.statements) {
    if (!(ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) || !st.moduleSpecifier) continue;
    const file = resolve(f, (st.moduleSpecifier as ts.StringLiteral).text);
    if (!file) continue;
    targets.add(file);
    if (!ts.isImportDeclaration(st)) continue;
    const bindings = st.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) imports.set(e.name.text, { file, name: (e.propertyName ?? e.name).text });
    if (st.importClause?.name) imports.set(st.importClause.name.text, { file, name: "default" });
  }
  return { source, imports, targets };
};

// The module, what it uses, and who uses it.
const core = tracked.filter(isCore);
const parsed = new Map<string, Parsed>(tracked.map((f) => [f, parse(f)]));
const included = new Set(core);
for (const f of core) for (const t of parsed.get(f)!.targets) if (!t.startsWith("src/components/ui/") && !t.startsWith("src/types/")) included.add(t);
for (const f of tracked) if ([...parsed.get(f)!.targets].some((t) => isCore(t))) included.add(f);

const module_ = node("Module", "student-permissions", { description: "Student permission (On Duty) requests, approvals and their effect on attendance" });
const fileKey = (f: string) => node(isTest(f) ? "TestFile" : "File", f, { layer: layerOf(f), inModule: isCore(f) });

// Top-level declarations of a file, by name.
const declarations = (source: ts.SourceFile) => {
  const out = new Map<string, { node: ts.Node; exported: boolean }>();
  for (const st of source.statements) {
    const exported = !!(ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) out.set(st.name.text, { node: st, exported });
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) out.set(d.name.text, { node: d, exported });
  }
  return out;
};

// Constants used as collection names, e.g. PROGRAMME_ATTENDANCE = "programmeAttendance".
const constants = new Map<string, string>();
for (const t of text.values()) for (const m of t.matchAll(/(?:export )?const ([A-Z][A-Z0-9_]+) = "([A-Za-z]+)";/g)) constants.set(m[1], m[2]);

for (const f of included) {
  const key = fileKey(f);
  if (isCore(f)) rel(module_, "CONTAINS", key);
  for (const t of parsed.get(f)!.targets) if (included.has(t)) rel(key, isTest(f) ? "TESTS" : "IMPORTS", fileKey(t));
}

const functionKey = (file: string, name: string) => node("Function", `${file}#${name}`, { name, file });
for (const f of included) {
  if (isTest(f)) continue;
  const { source, imports } = parsed.get(f)!;
  const decls = declarations(source);
  for (const [name, decl] of decls) {
    // Outside the module only the functions that the module or its callers reach are interesting; they are added by use.
    if (!isCore(f) && !included.has(f)) continue;
    let writes = false;
    const collections = new Set<string>();
    const uses: string[] = [];
    const walk = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const method = n.expression.name.text;
        const arg = n.arguments[0];
        if (method === "collection" && arg) {
          const value = ts.isStringLiteralLike(arg) ? arg.text : ts.isIdentifier(arg) ? constants.get(arg.text) : undefined;
          if (value) collections.add(value);
        }
        if (["set", "update", "create", "delete"].includes(method) && /\b(tx|batch|ref|doc)\b/i.test(n.expression.expression.getText())) writes = true;
      }
      if (ts.isIdentifier(n) && n.text !== name && (imports.has(n.text) || decls.has(n.text))) uses.push(n.text);
      ts.forEachChild(n, walk);
    };
    walk(decl.node);
    if (!isCore(f) && !uses.some((u) => imports.has(u) && isCore(imports.get(u)!.file))) continue;
    const key = functionKey(f, name);
    nodes.get(key)!.props.exported = decl.exported;
    rel(fileKey(f), "DEFINES", key);
    for (const c of collections) if (c !== "colleges") rel(key, "USES_COLLECTION", node("Collection", c), { writesInSameFunction: writes });
    for (const u of new Set(uses)) {
      const target = imports.get(u) ?? { file: f, name: u };
      if (included.has(target.file)) rel(key, "USES", functionKey(target.file, target.name));
    }
  }
}
// A used function that was only referenced (not walked) still belongs to its file.
for (const [key, n] of nodes) if (n.label === "Function") rel(fileKey(n.props.file as string), "DEFINES", key);

// ── API routes and the screens that call them ────────────────────────────────

const routes = [...included].filter((f) => f.startsWith("src/app/api/") && f.endsWith("/route.ts") && isCore(f));
const actionKey = (a: string) => node("Action", a);
for (const f of routes) {
  const url = `/${f.replace(/^src\/app\//, "").replace(/\/route\.ts$/, "")}`;
  const methods = [...text.get(f)!.matchAll(/export (?:async )?function (GET|POST|PATCH|PUT|DELETE)\b/g)].map((m) => m[1]);
  const route = node("ApiRoute", url, { methods });
  rel(fileKey(f), "SERVES", route);
  for (const m of text.get(f)!.matchAll(/case "([A-Z_]+)":/g)) rel(route, "HANDLES", actionKey(m[1]));
  // `[id]` and any `${...}` in a caller both read as ":p", and a `const BASE = "/api/..."` is filled in first.
  const wanted = new RegExp(`${url.replace(/\[\w+\]/g, ":p")}(?![\\w/-])`);
  for (const caller of included) {
    if (caller === f || isTest(caller) || caller.startsWith("src/app/api/")) continue;
    let body = text.get(caller)!;
    for (const m of body.matchAll(/const (\w+) = "(\/api\/[^"]+)";/g)) body = body.replaceAll(`\${${m[1]}}`, m[2]);
    if (wanted.test(body.replace(/\$\{[^}]*\}/g, ":p"))) rel(fileKey(caller), "CALLS_API", route);
  }
}

// ── lifecycle, stages, types: read from the code itself ──────────────────────

const load = async (f: string) => import(pathToFileURL(path.join(root, f)).href);
const lifecycle = await load("src/lib/studentPermissions/lifecycle.ts");
const types = await load("src/lib/studentPermissions/types.ts");
const categories = await load("src/lib/studentPermissions/categories.ts");

for (const [state, display] of Object.entries(lifecycle.STATE_DISPLAY as Record<string, { label: string }>)) {
  rel(module_, "HAS_STATE", node("State", state, { label: display.label, terminal: Object.keys(lifecycle.TRANSITIONS[state]).length === 0 }));
}
for (const [state, moves] of Object.entries(lifecycle.TRANSITIONS as Record<string, Record<string, string[]>>)) {
  for (const [action, next] of Object.entries(moves)) {
    rel(node("State", state), "ALLOWS", actionKey(action));
    for (const to of next) rel(node("State", state), "TRANSITIONS_TO", node("State", to), { action });
  }
}
for (const [stage, label] of Object.entries(types.PERMISSION_STAGE_LABELS as Record<string, string>)) rel(module_, "HAS_STAGE", node("Stage", stage, { label }));
for (const group of categories.PERMISSION_GROUPS as { id: string; label: string; items: { id: string; label: string }[] }[]) {
  const g = node("PermissionGroup", group.id, { label: group.label });
  rel(module_, "OFFERS", g);
  for (const item of group.items) rel(g, "INCLUDES", node("PermissionType", item.id, { label: item.label }));
}

// Who may do what. Written by hand from kind.ts and proofAfter.ts - check them there if the rules change.
const role = (r: string) => node("Role", r);
const may = (r: string, action: string, note: string) => rel(role(r), "MAY", actionKey(action), { note });
for (const a of ["SUBMIT_PROOF", "CANCEL", "RESUBMIT"]) may("REQUESTER", a, "their own request only");
for (const r of ["HOD", "PRINCIPAL", "VICE_PRINCIPAL"]) {
  const note = r === "HOD" ? "for a department they head; never their own request" : "any department; never their own request";
  for (const a of ["APPROVE", "REJECT", "REVOKE", "CANCEL", "EDIT", "VERIFY_PROOF", "RETURN_PROOF", "REJECT_PROOF", "MARK_DOCS_RECEIVED"]) may(r, a, note);
}

// ── design rules and bugs ────────────────────────────────────────────────────

const rulesFile = ".claude/rules/student-permissions.md";
const byName = [...included].map((f) => [f, path.posix.basename(f)] as const);
if (existsSync(path.join(root, rulesFile))) {
  let i = 0;
  for (const line of readFileSync(path.join(root, rulesFile), "utf8").split("\n")) {
    if (!line.startsWith("- ")) continue;
    const title = /\*\*(.+?)\*\*/.exec(line)?.[1] ?? line.slice(2, 60);
    const rule = node("Rule", `${++i}. ${title}`, { text: line.slice(2).replace(/\*\*|`/g, "") });
    rel(module_, "HAS_RULE", rule);
    for (const [f, base] of byName) if (line.includes(`\`${base}\``) || line.includes(`/${base}\``)) rel(rule, "ABOUT", fileKey(f));
  }
}

const lib = "src/lib/studentPermissions/";
const onDuty = "src/lib/studentAttendance/onDuty.ts";
const bugs: [number, string, string, string[]][] = [
  [1, "Section change after approval left the old section's sessions", "fixed", [`${lib}kind.ts`, `${lib}proofAfter.ts`]],
  [2, "Approving a large group could run past the request time limit", "fixed, not deployed", [onDuty, `${lib}notifications.ts`]],
  [3, "Proof links are permanent", "accepted, not planned", ["src/app/api/upload/student-permission-proof/route.ts"]],
  [4, "Withdrawing a proof-pending request gave no keep or remove choice", "fixed", [`${lib}service.ts`, `${lib}proofAfter.ts`]],
  [5, "On Duty day record could hit the index entry limit", "fixed, index deployed", [onDuty]],
  [6, "Honors / Minor marks made before the fix", "repair script; preview found none", [`${lib}repairProgramme.ts`]],
  [7, "Gate Pass and Unit Permission updates miss Honors / Minor sessions", "open", [onDuty]],
  [8, "Dates in messages were not DD/MM/YYYY", "fixed", [`${lib}notifications.ts`, `${lib}edit.ts`]],
  [9, "Student search and section list can leave students out", "fixed", ["src/app/api/college/student-permissions/student-lookup/route.ts"]],
  [10, "No audit entry when revoking after a rejected proof", "fixed", [`${lib}kind.ts`]],
  [11, "Tally check script does not count On Duty", "fixed", []],
];
for (const [id, summary, status, files] of bugs) {
  const bug = node("Bug", `Bug ${id}`, { number: id, summary, status, open: status === "open" });
  rel(module_, "HAS_BUG", bug);
  for (const f of files) if (included.has(f)) rel(bug, "AFFECTS", fileKey(f));
}

// ── load ─────────────────────────────────────────────────────────────────────

const count = (items: Iterable<string>) => [...items].reduce<Record<string, number>>((a, k) => ({ ...a, [k]: (a[k] ?? 0) + 1 }), {});
console.log(`Read from: ${root}`);
console.log("Nodes:", nodes.size, count([...nodes.values()].map((n) => n.label)));
console.log("Relationships:", rels.size, count([...rels.values()].map((r) => r.type)));
if (!apply) {
  console.log("\nDRY RUN - nothing was sent. Add --apply to load.");
  process.exit(0);
}

const { NEO4J_URI, NEO4J_USERNAME, NEO4J_PASSWORD, NEO4J_DATABASE } = process.env;
if (!NEO4J_URI || !NEO4J_USERNAME || !NEO4J_PASSWORD) throw new Error("NEO4J_URI, NEO4J_USERNAME and NEO4J_PASSWORD are required");
const endpoint = `https://${new URL(NEO4J_URI).host}/db/${NEO4J_DATABASE || "neo4j"}/query/v2`;
async function cypher(statement: string, parameters: Record<string, unknown> = {}) {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Basic ${Buffer.from(`${NEO4J_USERNAME}:${NEO4J_PASSWORD}`).toString("base64")}` },
    body: JSON.stringify({ statement, parameters }),
  });
  const body = (await res.json()) as { data?: { values: unknown[][] }; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length) throw new Error(`Neo4j ${res.status}: ${body.errors?.map((e) => e.message).join("; ") ?? "request failed"}`);
  return body.data?.values ?? [];
}

const [[others]] = await cypher("MATCH (n) WHERE NOT n:SPGraph RETURN count(n)");
console.log(`\nNodes already in the database that are not part of this graph (left alone): ${others}`);
await cypher("CREATE CONSTRAINT spgraph_key IF NOT EXISTS FOR (n:SPGraph) REQUIRE n.key IS UNIQUE");
await cypher("MATCH (n:SPGraph) DETACH DELETE n");
for (const label of new Set([...nodes.values()].map((n) => n.label))) {
  const rows = [...nodes].filter(([, n]) => n.label === label).map(([key, n]) => ({ key, props: n.props }));
  await cypher(`UNWIND $rows AS row CREATE (n:SPGraph:\`${label}\` {key: row.key}) SET n += row.props`, { rows });
}
for (const type of new Set([...rels.values()].map((r) => r.type))) {
  const rows = [...rels.values()].filter((r) => r.type === type);
  await cypher(`UNWIND $rows AS row MATCH (a:SPGraph {key: row.from}), (b:SPGraph {key: row.to}) CREATE (a)-[r:\`${type}\`]->(b) SET r += row.props`, { rows });
}
const [[n]] = await cypher("MATCH (n:SPGraph) RETURN count(n)");
const [[r]] = await cypher("MATCH (:SPGraph)-[r]->(:SPGraph) RETURN count(r)");
console.log(`Loaded ${n} nodes and ${r} relationships.`);
