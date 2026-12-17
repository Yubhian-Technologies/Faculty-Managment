import type { NavItem } from "./navConfig";
import { ROLE_LABELS } from "@/types/core";

export interface NavGroup {
  title: string | null;
  items: NavItem[];
}

/**
 * The sidebar's groups: a nav item that starts a `section` opens a new group, the items after it belong to it. A section that
 * repeats the one just above it (two pages that each carry "Campus Life" because either can be hidden for a person) continues
 * that group instead of showing its title twice.
 */
export function groupNavItems(items: NavItem[]): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (groups.length === 0 || (item.section && item.section !== last.title)) groups.push({ title: item.section ?? null, items: [] });
    groups[groups.length - 1].items.push(item);
  }
  return groups;
}

/**
 * The sidebar / drawer groups. A "Working as" seat labels its first page with the seat's name ("Head of
 * Department") - the switcher above already says that, so the sidebar leaves that lead group untitled
 * (Dashboard sits on its own at the top, like every other role's).
 */
export function sidebarNavGroups(items: NavItem[]): NavGroup[] {
  const groups = groupNavItems(items);
  const roleNames = new Set<string>(Object.values(ROLE_LABELS));
  if (groups[0]?.title && roleNames.has(groups[0].title)) groups[0] = { ...groups[0], title: null };
  return groups;
}

/** Puts the person's own hiring items (My Interviews, Demo Session - the first carries section "Hiring") as their
 *  own group just before the leave / personal groups (or at the end), never under Dashboard. */
export function withHiringGroup(items: NavItem[], hiring: NavItem[]): NavItem[] {
  const at = items.findIndex((it, i) => i > 0 && (it.section === "My Leave & Attendance" || it.section === "Personal"));
  return at === -1 ? [...items, ...hiring] : [...items.slice(0, at), ...hiring, ...items.slice(at)];
}
