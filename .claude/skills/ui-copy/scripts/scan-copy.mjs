// Lists every on-screen text of the app, screen by screen, and flags wording that breaks the
// rules in SKILL.md. Read only: it never changes a file. Parses the source (no dev server, no login).
//
//   node .claude/skills/ui-copy/scripts/scan-copy.mjs                     summary for the whole app
//   ... --screen /hod/leave-approvals     every text of one screen (the page + the components it uses)
//                                         add --flagged for flagged texts only
//   ... --files a.tsx b.tsx               only these files; exit code 1 when something is flagged
//   ... --rule failed-to                  every hit of one rule
//   ... --json out.json                   also write all texts and flags
import ts from "typescript";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i < 0 ? undefined : argv[i + 1]; };
const rel = (f) => relative(ROOT, f).replace(/\\/g, "/");

const ATTRS = new Set(["title", "description", "subtitle", "label", "placeholder", "hint", "help", "helpText", "helperText",
  "caption", "aria-label", "alt", "emptyText", "emptyMessage", "emptyTitle", "emptyDescription", "message", "confirmLabel",
  "cancelLabel", "confirmText", "cancelText", "tooltip", "heading", "text", "note", "searchPlaceholder", "submitLabel"]);
const PROPS = new Set([...ATTRS, "error", "header", "body", "warning"]);
const INLINE = new Set(["strong", "b", "em", "i", "span", "code", "br", "u"]);

// Pages for people outside the college, where "Please" is allowed (CLAUDE.md, UI language).
const OUTSIDE = /careers|candidate|offer|public|verify|feedback|visitor|\/apply/i;

const words = (s) => s.toLowerCase().replace(/\{[^}]*\}/g, " ").match(/[a-z]+/g) ?? [];
const RULES = [
  ["insensitive", /\b(?:stupid|dumb|idiot|crazy|insane|lame|cripple[d]?|retard\w*|blacklist\w*|whitelist\w*|slave|manpower|chairman|handicapped|peon|damn|hell|crap)\b/i],
  ["grammar", /\b(?:atleast|informations|datas|staffs|alot|recieve\w*|seperate\w*|occured|sucess\w*|kindly do|cannot able|did not (?:found|saved|marked)|does not (?:exists|has)|is not exist\w*|a (?:un(?!i)|in|em|ex)\w+|an? (?:the))\b|\b(?!(?:that|had|is)\b)([a-z]{2,}) \1\b/i],
  ["failed-to", /\b(?:Failed to|Could not|Couldn't|Couldn’t|Something went wrong|An error (?:has )?occurred|Oops)\b/i],
  ["successfully", /\bsuccessfully\b/i],
  ["please", /\bplease\b/i],
  ["exclamation", /[A-Za-z)]!(?:\s|$)/],
  ["filler", /\b(?:please note|note that|kindly|simply|easily|seamless(?:ly)?|effortless(?:ly)?|powerful|streamlin\w+|leverag\w+|robust|in order to|don't worry|comprehensive|intuitive|holistic|cutting[- ]edge|empower\w*|delve|hassle|all in one place|at a glance|real-time insights?|smartly?|various|ensure that|as needed|as required)\b/i],
  ["explains-ui", /\b(?:click(?:ing)? (?:on |the |here|below|above|this|any|a )|press the|tap (?:on )?the|this (?:page|screen|section|form|tab|module|dashboard|panel|table) (?:allows|lets|enables|helps|shows|displays|contains|provides|is used|is where)|use this (?:page|screen|section|form|tab|module)|(?:allows|enables|lets) you to|here you can|from here|you can (?:view|see|manage|use|add|edit|create)\b)/i],
  ["verb-stack", /^(?:(?:view|manage|track|monitor|create|review|oversee|configure|analy[sz]e|organi[sz]e|add|edit|update),? ){1,}(?:and|&) (?:view|manage|track|monitor|create|review|oversee|configure|analy[sz]e|organi[sz]e|add|edit|update|delete)\b/i],
  ["code-word", /\b(?:undefined|null|NaN|Firestore|Firebase|backend|payload|endpoint|boolean|uid|docId|[a-z]+Ids? (?:is|are|required|and))\b/],
  ["short-form", /\b(?:Dept|Depts|Sem|Mentoring|Invigilator's duty list)\b\.?/],
  ["dash-break", / [-–—] (?=[a-z])/],
];

function flags(text, kind, file) {
  const out = [];
  for (const [name, re] of RULES) {
    if (name === "please" && OUTSIDE.test(file)) continue;
    if (re.test(text)) out.push(name);
  }
  for (const s of text.split(/[.?!:](?:\s|$)/)) if (s.trim().split(/\s+/).length > 20) { out.push("long-sentence"); break; }
  if (kind === "description" && (text.match(/[.?!](?=\s|$)/g) ?? []).length > 2) out.push("over-explained");
  return out;
}

const STOP = new Set("a an the of for and or to in on by with your you all this that is are be from its their each every view manage see list show shows page".split(" "));
const stem = (w) => w.replace(/(?:ies)$/, "y").replace(/s$/, "");
/** The description only says the title again. */
function repeats(title, desc) {
  const t = new Set(words(title).map(stem)), d = words(desc).filter((w) => !STOP.has(w)).map(stem);
  return d.length > 0 && d.length <= 12 && d.filter((w) => t.has(w)).length / d.length >= 0.7;
}

function scanFile(file) {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const texts = [], imports = [];
  const add = (node, kind, raw) => {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!/[A-Za-z]{2}/.test(text.replace(/\{…\}/g, ""))) return;
    if (text.startsWith("__") || /^[a-z0-9_./:#?=&%-]+$/.test(text) && kind !== "text") return; // keys, paths
    texts.push({ line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, kind, text, flags: flags(text, kind, rel(file)) });
  };
  const unescape = (s) => s.replace(/&apos;|&rsquo;|&#39;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&[lg]t;/g, "").replace(/&middot;/g, "·").replace(/&ndash;/g, "–").replace(/&mdash;/g, "—").replace(/&hellip;/g, "…").replace(/&rarr;/g, "→");
  const lit = (n) => ts.isStringLiteralLike(n) ? n.text
    : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => "{…}" + s.literal.text).join("") : undefined;
  // Strings an expression can show: "a", `a ${b}`, x ? "a" : "b", x && "a", x ?? "a"
  const shown = (n, kind) => {
    if (!n) return;
    const s = lit(n);
    if (s !== undefined) return add(n, kind, s);
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return shown(n.expression, kind);
    if (ts.isConditionalExpression(n)) { shown(n.whenTrue, kind); shown(n.whenFalse, kind); }
    else if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind)) {
      if (n.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) shown(n.left, kind);
      shown(n.right, kind);
    }
  };
  const tagOf = (e) => (ts.isJsxElement(e) ? e.openingElement : e).tagName.getText();
  const flat = (el) => el.children.map((c) =>
    ts.isJsxText(c) ? unescape(c.text)
    : ts.isJsxExpression(c) ? (c.expression ? lit(c.expression) ?? "{…}" : "")
    : ts.isJsxElement(c) && INLINE.has(tagOf(c)) ? flat(c) : " ").join("");
  const hasText = (el) => el.children.some((c) => ts.isJsxText(c) && /[A-Za-z]/.test(c.text));

  const visit = (n, inside) => {
    if (ts.isImportDeclaration(n) || (ts.isExportDeclaration(n) && n.moduleSpecifier)) imports.push(n.moduleSpecifier.text);
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) imports.push(n.arguments[0].text);
    if (ts.isJsxElement(n) || ts.isJsxFragment(n)) {
      const own = hasText(n);
      if (own && !inside) add(n, "text", flat(n));
      for (const c of n.children) if (ts.isJsxExpression(c) && c.expression && !(own && lit(c.expression) !== undefined)) shown(c.expression, "text");
      if (ts.isJsxElement(n)) visit(n.openingElement, false);
      for (const c of n.children) visit(c, (own || inside) && ts.isJsxElement(c) && INLINE.has(tagOf(c)));
      return;
    }
    if (ts.isJsxAttributes(n)) {
      const at = {};
      for (const a of n.properties) if (ts.isJsxAttribute(a) && a.initializer) {
        const name = a.name.getText();
        if (!ATTRS.has(name)) continue;
        const e = ts.isJsxExpression(a.initializer) ? a.initializer.expression : a.initializer;
        shown(e, name);
        if (e && lit(e) !== undefined) at[name] = lit(e);
      }
      const d = at.description ?? at.subtitle;
      if (at.title && d && repeats(at.title, d)) texts.filter((t) => t.text === d.replace(/\s+/g, " ").trim()).forEach((t) => t.flags.push("repeats-title"));
    }
    if (ts.isPropertyAssignment(n) && PROPS.has(n.name.getText().replace(/["']/g, ""))) shown(n.initializer, n.name.getText().replace(/["']/g, ""));
    if (ts.isCallExpression(n) && /^(?:set\w*(?:Error|Message|Notice)|toast\.\w+|confirm|window\.confirm|alert)$/.test(n.expression.getText())) shown(n.arguments[0], "message");
    ts.forEachChild(n, (c) => visit(c, false));
  };
  visit(sf, false);
  return { file, texts, imports };
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  return e.isDirectory() ? walk(p) : /\.tsx?$/.test(e.name) && !/\.(?:test|spec|d)\.tsx?$/.test(e.name) ? [p] : [];
});
const resolveImport = (from, spec) => {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  return [".tsx", ".ts", "/index.tsx", "/index.ts"].map((x) => base + x).find((x) => existsSync(x)) ?? null;
};
const routeOf = (page) => "/" + rel(page).replace(/^src\/app\//, "").replace(/\/?page\.tsx$/, "").split("/").filter((s) => !/^\(.*\)$/.test(s)).join("/");
const show = (r, onlyFlagged) => {
  const list = r.texts.filter((t) => !onlyFlagged || t.flags.length);
  if (!list.length) return;
  console.log(`\n${rel(r.file)}`);
  for (const t of list) console.log(`  ${t.line}\t${t.kind}\t${t.text}${t.flags.length ? `   <-- ${t.flags.join(", ")}` : ""}`);
};
// The app's own words: components, pages, API messages. Library internals count only for API-style messages.
const inScope = (f) => !/\/components\/ui\//.test(f.replace(/\\/g, "/"));

const fi = argv.indexOf("--files");
if (fi >= 0) {
  const files = argv.slice(fi + 1).filter((a) => !a.startsWith("--"));
  let n = 0;
  for (const f of files) { const r = scanFile(resolve(f)); show(r, true); n += r.texts.filter((t) => t.flags.length).length; }
  console.log(`\n${n} flagged text(s) in ${files.length} file(s).`);
  process.exit(n ? 1 : 0);
}

if (opt("--screen")) {
  const want = opt("--screen").replace(/^([A-Za-z]:)?.*Git(?=\/)/, "").replace(/\/$/, "") || "/";
  const page = walk(join(SRC, "app")).filter((f) => /[\\/]page\.tsx$/.test(f)).find((f) => routeOf(f) === want);
  if (!page) { console.error(`No screen ${want}. In Git Bash pass it without the leading slash's rewrite: MSYS_NO_PATHCONV=1`); process.exit(2); }
  const seen = new Set(), queue = [page], results = [];
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f)) continue;
    seen.add(f);
    const r = scanFile(f);
    if (f.endsWith(".tsx") && inScope(f)) results.push(r);
    for (const s of r.imports) { const t = resolveImport(f, s); if (t && t.endsWith(".tsx")) queue.push(t); }
  }
  results.forEach((r) => show(r, argv.includes("--flagged")));
  const all = results.flatMap((r) => r.texts);
  console.log(`\n${want}: ${all.length} texts in ${results.length} files, ${all.filter((t) => t.flags.length).length} flagged.`);
  process.exit(0);
}

const results = walk(SRC).filter(inScope).map(scanFile).filter((r) => r.texts.length);
const all = results.flatMap((r) => r.texts.map((t) => ({ file: rel(r.file), ...t })));
if (opt("--json")) writeFileSync(opt("--json"), JSON.stringify(all, null, 1));
if (opt("--rule")) {
  for (const t of all.filter((t) => t.flags.includes(opt("--rule")))) console.log(`${t.file}:${t.line}\t${t.text}`);
} else {
  const by = {}, area = {};
  for (const t of all) {
    const a = t.file.replace(/^src\//, "").replace(/\((?:[^)]*)\)\//g, "").split("/").slice(0, t.file.includes("/api/") ? 3 : 2).join("/");
    (area[a] ??= [0, 0])[0]++;
    if (t.flags.length) area[a][1]++;
    for (const f of new Set(t.flags)) by[f] = (by[f] ?? 0) + 1;
  }
  console.log(`${all.length} texts in ${results.length} files; ${all.filter((t) => t.flags.length).length} flagged.\n`);
  for (const [k, v] of Object.entries(by).sort((a, b) => b[1] - a[1])) console.log(`${String(v).padStart(6)}  ${k}`);
  // Over-explaining is not a banned word; it is volume. Rank files by words of help text.
  const help = {};
  for (const t of all) {
    const n = t.text.split(" ").length;
    if (n < 9 || !t.file.endsWith(".tsx") || t.kind === "message" || t.kind === "error") continue;
    (help[t.file] ??= [0, 0])[0]++;
    help[t.file][1] += n;
  }
  const h = Object.entries(help).sort((a, b) => b[1][1] - a[1][1]);
  console.log(`\nhelp texts of 9+ words: ${h.reduce((a, x) => a + x[1][0], 0)} (${h.reduce((a, x) => a + x[1][1], 0)} words). Wordiest files:`);
  for (const [k, [n, w]] of h.slice(0, 25)) console.log(`${String(w).padStart(6)} words in ${n}\t${k}`);
  console.log("\nflagged / texts by area");
  for (const [k, [n, f]] of Object.entries(area).sort((a, b) => b[1][1] - a[1][1]).slice(0, 25)) console.log(`${String(f).padStart(6)} / ${n}  ${k}`);
}
