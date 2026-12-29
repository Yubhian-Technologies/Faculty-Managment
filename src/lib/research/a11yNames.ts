// Accessible names for R&D controls that have no visible text of their own (a textarea named only by its placeholder, an
// icon-only delete button, a filter box). One place, so the wording is the same on every screen and is tested.

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** "Reason for rejecting "<record>" by <owner>" - the record and / or owner when known, else the plain form. */
export function rejectReasonLabel(subject?: unknown, ownerName?: unknown, verb: "rejecting" | "sending back" = "rejecting"): string {
  const s = clean(subject);
  const o = clean(ownerName);
  const what = s ? ` "${clip(s)}"` : "";
  const by = o ? ` by ${clip(o)}` : "";
  if (!what && !by) return verb === "rejecting" ? "Reason for rejection" : "Reason for sending back";
  return `Reason for ${verb}${what}${by}`;
}

/** "Remove author 2: Asha Rao" (the name only when it has been entered). `index` is zero-based. */
export function removeAuthorLabel(index: number, name?: unknown): string {
  const n = clean(name);
  return `Remove author ${index + 1}${n ? `: ${clip(n)}` : ""}`;
}

/** "Remove faculty consultant 2: Asha Rao". `index` is zero-based. */
export function removeConsultantLabel(index: number, name?: unknown): string {
  const n = clean(name);
  return `Remove faculty consultant ${index + 1}${n ? `: ${clip(n)}` : ""}`;
}

/** The review filter bar: "Filter by Department", "Search faculty by name", "Filter by <extra filter>". */
export const FILTER_NAMES = {
  department: "Filter by department",
  name: "Search faculty by name",
  extra: (label: string) => `Filter by ${clean(label) || "option"}`,
  clear: "Clear filters",
} as const;
