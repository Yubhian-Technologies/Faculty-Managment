import type { NavItem } from "@/components/layout/navConfig";
import type { NavEdit } from "@/types";

/**
 * Applies a college's custom tab layout to the sidebar items a login already
 * has (built-in items AFTER the usual visibility filtering, plus any custom
 * tabs for the login's roles):
 *   1. custom tabs are added (unless hidden),
 *   2. everything is sorted by the saved order - tabs the order doesn't list
 *      keep their relative position after the listed ones,
 *   3. each module's tabs are kept together in one block (modules in the
 *      order they first appear; tabs keep the saved order inside their module),
 *   4. section headers are recomputed, because filterVisibleNavItems derives
 *      them from the DEFAULT order and a moved tab would otherwise carry a
 *      stale header into a different place.
 *
 * With no saved order and no custom tabs the input is returned untouched, so a
 * college that never customises anything behaves exactly as before.
 */
export function applyNavLayout(
  items: NavItem[],
  opts: { order?: readonly string[]; customItems?: readonly NavItem[]; hiddenHrefs?: readonly string[]; edits?: readonly NavEdit[] }
): NavItem[] {
  const order = opts.order ?? [];
  const hidden = new Set(opts.hiddenHrefs ?? []);
  const custom = (opts.customItems ?? []).filter((c) => !hidden.has(c.href));
  const edit = new Map((opts.edits ?? []).map((e) => [e.href, e]));
  if (order.length === 0 && custom.length === 0 && edit.size === 0) return items;

  // Each built-in item's module = the section header it sits under right now, unless an edit moves it to another
  // one. The edited section counts from the start, so the tab is grouped there and no heading is shown twice.
  type Tagged = { item: NavItem; module: string };
  const tagged: Tagged[] = [];
  let current = "General";
  for (const item of items) {
    if (item.section) current = item.section;
    tagged.push({ item, module: edit.get(item.href)?.section || current });
  }
  const have = new Set(items.map((i) => i.href));
  // A custom tab with an explicit section forms its own module; without one it
  // inherits whatever it ends up following (resolved after sorting).
  const extra: Tagged[] = custom
    .filter((c) => !have.has(c.href))
    .map((c) => ({ item: c, module: edit.get(c.href)?.section || c.section || "" }));

  const all = [...tagged, ...extra];
  const rank = new Map(order.map((href, i) => [href, i]));
  const bySaved = all
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => rank.has(t.item.href))
    .sort((a, b) => rank.get(a.t.item.href)! - rank.get(b.t.item.href)! || a.i - b.i);

  // A tab whose saved place sits inside ANOTHER module (it moved module after the order was saved) goes back to
  // its default place in its own module: right after the nearest tab that precedes it by default in that module.
  // A module's "home" is its longest run in the saved order; tabs in its other runs are the strays.
  const runs: { module: string; from: number; to: number }[] = [];
  bySaved.forEach(({ t }, j) => {
    const last = runs[runs.length - 1];
    // A custom tab with no section belongs to the run it sits in - it never splits one.
    if (last && (last.module === t.module || !t.module)) last.to = j;
    else runs.push({ module: t.module, from: j, to: j });
  });
  const home = new Map<string, { from: number; to: number }>();
  for (const r of runs) {
    if (!r.module) continue; // a custom tab with no section has no module of its own
    const h = home.get(r.module);
    if (!h || r.to - r.from > h.to - h.from) home.set(r.module, r);
  }
  const savedRank = new Map<number, number>(); // index in `all` -> effective rank
  const stray: { i: number; module: string }[] = [];
  bySaved.forEach(({ t, i }, j) => {
    const h = home.get(t.module);
    if (h && (j < h.from || j > h.to)) stray.push({ i, module: t.module });
    else savedRank.set(i, rank.get(t.item.href)!);
  });
  for (const s of stray) {
    // Nearest earlier tab of the same module (default order) that kept its saved place.
    let anchor: number | undefined;
    for (let k = s.i - 1; k >= 0 && anchor === undefined; k--) {
      if (all[k].module === s.module && savedRank.has(k)) anchor = savedRank.get(k);
    }
    if (anchor === undefined) {
      const mates = [...savedRank].filter(([k]) => all[k].module === s.module).map(([, r]) => r);
      anchor = mates.length ? Math.min(...mates) - 1 : rank.get(all[s.i].item.href)!;
    }
    savedRank.set(s.i, anchor + 0.001 * (s.i + 1) / all.length); // after the anchor, default order among strays
  }
  const listed = bySaved
    .sort((a, b) => savedRank.get(a.i)! - savedRank.get(b.i)! || a.i - b.i)
    .map(({ t }) => t);
  const unlisted = all.filter((t) => !rank.has(t.item.href));

  // A custom tab with no section belongs to the module it lands in.
  let landed = "General";
  const resolved = [...listed, ...unlisted].map(({ item, module }) => {
    landed = module || landed;
    return { item, module: landed };
  });

  // Each module stays in ONE block (modules in the order they first appear, tabs keep the saved order inside
  // their module). Without this, a saved order made before a tab moved to another module (e.g. Meetings: Students
  // -> Academics) put that tab in the middle of another module and split both into two blocks each - "Students",
  // "Academics", "Students" again, "Academics" again.
  const moduleRank = new Map<string, number>();
  // The headerless first group (the Dashboard) has no heading of its own, so when it sits after another group it reads
  // as the last tab of THAT group ("Dashboard" under "Administration"). When the saved order doesn't list any of its
  // tabs - a College Admin sees the Principal's pages under /college-admin, which the order never mentions - it stays
  // where it is by default: first.
  if (!listed.some((t) => t.module === "General")) moduleRank.set("General", -1);
  for (const t of resolved) if (!moduleRank.has(t.module)) moduleRank.set(t.module, moduleRank.size);
  const sorted = resolved
    .map((t, i) => ({ t, i }))
    .sort((a, b) => moduleRank.get(a.t.module)! - moduleRank.get(b.t.module)! || a.i - b.i)
    .map(({ t }) => t);

  let prev = "General";
  return sorted.map(({ item, module }) => {
    const e = edit.get(item.href);
    const header = module !== prev && module !== "General" ? module : undefined;
    prev = module;
    return { ...item, label: e?.label || item.label, section: header };
  });
}

/** Sidebar entries for a role's custom tabs. */
export function customPagesToNavItems(
  pages: readonly { id: string; title: string; iconName: string; section?: string; roles: readonly string[] }[],
  heldRoles: readonly string[],
  hrefOf: (id: string) => string
): NavItem[] {
  return pages
    .filter((p) => p.roles.some((r) => heldRoles.includes(r)))
    .map((p) => ({
      label: p.title,
      href: hrefOf(p.id),
      iconName: p.iconName,
      roles: p.roles as NavItem["roles"],
      section: p.section || undefined,
    }));
}
