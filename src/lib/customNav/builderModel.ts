import type { NavItem } from "@/components/layout/navConfig";
import type { CustomPageSummary, NavEdit } from "@/types";
import { customPageHref } from "@/types";
import { applyNavLayout, customPagesToNavItems } from "./applyLayout";

/** One numbered line in the Super Admin's tab-layout builder. */
export interface BuilderRow {
  href: string;
  label: string;
  iconName: string;
  /** The section this tab sits under now (default or edited); "" for none. */
  module: string;
  /** What the tab is called / sits under with no edit - edits are stored only where they differ. */
  defaultLabel: string;
  defaultModule: string;
  kind: "builtin" | "custom";
  pageId?: string;
  /** Custom tabs only: the page's master switch. */
  enabled?: boolean;
}

/**
 * The full, ordered tab list for one role as the builder shows it: every
 * built-in tab (hidden ones included - hiding is a toggle, not removal) and the
 * role's custom tabs, sorted by the saved order.
 */
export function buildRows(role: string, builtIn: NavItem[], pages: readonly CustomPageSummary[], order: readonly string[] | undefined, edits: readonly NavEdit[] = []): BuilderRow[] {
  const moduleOf = new Map<string, string>();
  let current = "";
  for (const item of builtIn) {
    if (item.section) current = item.section;
    moduleOf.set(item.href, current);
  }
  const forRole = pages.filter((p) => p.roles.includes(role as CustomPageSummary["roles"][number]));
  const customItems = customPagesToNavItems(forRole, [role], customPageHref);
  const sorted = applyNavLayout(builtIn, { order, customItems, edits });
  const edit = new Map(edits.map((e) => [e.href, e]));
  const labelOf = new Map(builtIn.map((i) => [i.href, i.label]));
  const pageByHref = new Map(forRole.map((p) => [customPageHref(p.id), p]));

  return sorted.map((item): BuilderRow => {
    const page = pageByHref.get(item.href);
    const defaultModule = page ? page.section ?? "" : moduleOf.get(item.href) ?? "";
    return {
      href: item.href,
      label: item.label,
      iconName: item.iconName,
      defaultLabel: page ? page.title : labelOf.get(item.href) ?? item.label,
      defaultModule,
      module: edit.get(item.href)?.section ?? defaultModule,
      kind: page ? "custom" : "builtin",
      pageId: page?.id,
      enabled: page?.enabled,
    };
  });
}

/** Moves the row at `from` so it ends up at index `to` (both clamped). */
export function moveRow<T>(rows: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= rows.length) return [...rows];
  const target = Math.max(0, Math.min(rows.length - 1, to));
  const out = [...rows];
  const [row] = out.splice(from, 1);
  out.splice(target, 0, row);
  return out;
}

/** Inserts `row` so it ends up at index `index` (clamped). */
export function insertRow<T>(rows: readonly T[], index: number, row: T): T[] {
  const at = Math.max(0, Math.min(rows.length, index));
  return [...rows.slice(0, at), row, ...rows.slice(at)];
}

export const toOrder = (rows: readonly Pick<BuilderRow, "href">[]): string[] => rows.map((r) => r.href);

/**
 * The hidden list to save for a role: whatever the college already hides that
 * the builder doesn't manage (e.g. tabs injected at runtime) is kept as is, and
 * the builder's own toggles replace the rest.
 */
export function mergeHidden(existing: readonly string[], managedHrefs: readonly string[], nowHidden: ReadonlySet<string>): string[] {
  const managed = new Set(managedHrefs);
  const kept = existing.filter((h) => !managed.has(h));
  return [...kept, ...managedHrefs.filter((h) => nowHidden.has(h))];
}

/** Gives a row a new section and parks it at the end of that section, so the sidebar shows one header, not two. */
export function setSection(rows: readonly BuilderRow[], index: number, section: string): BuilderRow[] {
  const row = { ...rows[index], module: section.trim() };
  const rest = rows.filter((_, i) => i !== index);
  const last = rest.map((r) => r.module).lastIndexOf(row.module);
  return insertRow(rest, last < 0 ? rest.length : last + 1, row);
}

/** Renames a section: every row under `from` moves to `to` (rows are already contiguous). */
export function renameSection(rows: readonly BuilderRow[], from: string, to: string): BuilderRow[] {
  return rows.map((r) => (r.module === from ? { ...r, module: to.trim() } : r));
}

/** The edits to save: only labels / sections that differ from the defaults. A top-level tab saved as "General". */
export function toEdits(rows: readonly BuilderRow[]): NavEdit[] {
  const out: NavEdit[] = [];
  for (const r of rows) {
    const label = r.label.trim();
    const e: NavEdit = { href: r.href };
    if (label && label !== r.defaultLabel) e.label = label;
    if (r.module !== r.defaultModule) e.section = r.module || "General";
    if (e.label || e.section) out.push(e);
  }
  return out;
}
