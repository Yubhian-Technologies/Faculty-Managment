// The small amount of formatting a registration form allows in its descriptions and question titles: bold, italic, underline, links
// and line breaks, like Google Forms. Anything typed or pasted is reduced to exactly that, in one place, on the browser and on the
// server, so what is stored is always safe to show. Stored as a tiny HTML string; shown as React elements (never as raw HTML).

export type RichNode =
  | { t: "text"; v: string }
  | { t: "br" }
  | { t: "el"; tag: "b" | "i" | "u" | "a"; href?: string; children: RichNode[] };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ""; }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, "&quot;");

/** Only web and mail links; no scripts, no spaces, not absurdly long. */
export function safeHref(raw: string): string | null {
  const url = decode(raw).trim();
  return /^(https?:\/\/|mailto:)[^\s<>"']{1,500}$/i.test(url) ? url : null;
}

const BOLD = new Set(["b", "strong"]), ITALIC = new Set(["i", "em"]), BLOCK = new Set(["div", "p", "li", "h1", "h2", "h3", "h4", "tr"]);

/** Reads any HTML (a contentEditable's, a paste) into the allowed nodes only. */
export function parseRich(raw: string): RichNode[] {
  const root: RichNode[] = [];
  const stack: { tag: string; node: Extract<RichNode, { t: "el" }> }[] = [];
  const here = () => (stack.length ? stack[stack.length - 1].node.children : root);
  const lineBreak = () => { const c = here(); if (c.length && c[c.length - 1].t !== "br") c.push({ t: "br" }); };
  for (const tok of raw.match(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+|</g) ?? []) {
    if (tok.startsWith("<!--")) continue;
    const m = /^<(\/?)([a-zA-Z0-9]+)([^>]*)>$/.exec(tok);
    if (!m) { const v = decode(tok); if (v) here().push({ t: "text", v }); continue; }
    const closing = m[1] === "/", name = m[2].toLowerCase();
    const tag = BOLD.has(name) ? "b" : ITALIC.has(name) ? "i" : name === "u" ? "u" : name === "a" ? "a" : null;
    if (name === "br") { if (!closing) here().push({ t: "br" }); continue; }
    if (tag) {
      if (closing) { const at = stack.map((s) => s.tag).lastIndexOf(tag); if (at >= 0) stack.length = at; continue; }
      let href: string | undefined;
      if (tag === "a") { const h = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]); href = safeHref(h?.[1] ?? h?.[2] ?? h?.[3] ?? "") ?? undefined; }
      const node: Extract<RichNode, { t: "el" }> = { t: "el", tag, ...(href ? { href } : {}), children: [] };
      here().push(node); stack.push({ tag, node });
      continue;
    }
    if (BLOCK.has(name) && !closing) lineBreak();
  }
  // A trailing break only ever comes from the browser's own empty line.
  while (root.length && root[root.length - 1].t === "br") root.pop();
  return root;
}

function write(nodes: RichNode[]): string {
  return nodes.map((n) => {
    if (n.t === "text") return escapeText(n.v);
    if (n.t === "br") return "<br>";
    const inner = write(n.children);
    if (!inner) return "";
    return n.tag === "a" ? (n.href ? `<a href="${escapeAttr(n.href)}">${inner}</a>` : inner) : `<${n.tag}>${inner}</${n.tag}>`;
  }).join("");
}

/** The canonical, safe form of whatever formatting was typed or pasted. */
export const sanitizeRich = (raw: string): string => write(parseRich(raw ?? "")).trim();

function text(nodes: RichNode[]): string {
  return nodes.map((n) => (n.t === "text" ? n.v : n.t === "br" ? " " : text(n.children))).join("");
}

/** The words without the formatting: for lengths, exports, messages and labels read aloud. */
export const plainText = (html: string | undefined): string => text(parseRich(html ?? "")).replace(/\s+/g, " ").trim();
