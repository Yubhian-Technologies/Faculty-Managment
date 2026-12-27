import type { ExamConfigComponent, MidCombineRule } from "@/types";

// How the internal total is worked out from the Exam Cell's breakdown (pure; shared by the faculty's entry page, the
// HOD / Principal internal marks pages, the counselling sheet and the printed register).
//   ADD        every active component added up (the rule before this setting; a configuration without one).
//   BEST_80_20 the two components marked Mid I / Mid II (`combineAs`) count once, as the better of the two x 0.8 + the
//              other x 0.2; every other active component is added on. The two must have the same maximum, which then
//              counts once in the Internal Maximum Marks (Mid I 30 + Mid II 30 + Assignment 5 -> 35).
// A component with no marks counts 0, as in the plain sum; nothing entered at all = null.

export const MID_COMBINE_LABELS: Record<MidCombineRule, string> = {
  ADD: "Add Up",
  BEST_80_20: "Best × 0.8 + Least × 0.2",
};

type Comp = Pick<ExamConfigComponent, "id"> & { maxMarks: number | string; isActive?: boolean; combineAs?: 1 | 2 | number; name?: string };

export const ruleOf = (rule: unknown): MidCombineRule => (rule === "BEST_80_20" ? "BEST_80_20" : "ADD");

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The two Mid components of a BEST_80_20 breakdown (Mid I first), or null (ADD, or not set up right). */
export function midPair<C extends Comp>(components: readonly C[], rule: unknown): [C, C] | null {
  if (ruleOf(rule) !== "BEST_80_20") return null;
  const active = components.filter((c) => c.isActive !== false);
  const one = active.filter((c) => c.combineAs === 1);
  const two = active.filter((c) => c.combineAs === 2);
  return one.length === 1 && two.length === 1 ? [one[0], two[0]] : null;
}

/** What the active components add up to under the rule (the Mid pair counts once). */
export function breakdownTotal(components: readonly Comp[], rule: unknown): number {
  const active = components.filter((c) => c.isActive !== false);
  const sum = active.reduce((n, c) => n + (Number(c.maxMarks) || 0), 0);
  const pair = midPair(components, rule);
  return round2(pair ? sum - (Number(pair[0].maxMarks) || 0) : sum);
}

/** Why a breakdown can't use the rule, or null. */
export function midCombineError(components: readonly Comp[], rule: unknown): string | null {
  if (ruleOf(rule) !== "BEST_80_20") return null;
  const active = components.filter((c) => c.isActive !== false);
  const one = active.filter((c) => c.combineAs === 1), two = active.filter((c) => c.combineAs === 2);
  if (one.length !== 1 || two.length !== 1) return "Mark one active component as Mid I and one as Mid II for Best × 0.8 + Least × 0.2";
  if (Number(one[0].maxMarks) !== Number(two[0].maxMarks)) return "Mid I and Mid II need the same maximum marks for Best × 0.8 + Least × 0.2";
  return null;
}

/** 0.8 x the better + 0.2 x the other (missing = 0), to 2 decimals; null when neither has marks. */
export function bestLeast(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null && b == null) return null;
  const x = a ?? 0, y = b ?? 0;
  return round2(0.8 * Math.max(x, y) + 0.2 * Math.min(x, y));
}

/** The internal total of one student: `valueOf(component)` = its marks or null. Null when nothing is entered. */
export function internalTotal<C extends Comp>(components: readonly C[], rule: unknown, valueOf: (c: C) => number | null | undefined): number | null {
  const active = components.filter((c) => c.isActive !== false);
  const pair = midPair(components, rule);
  const inPair = new Set(pair ? [pair[0].id, pair[1].id] : []);
  let any = false;
  let total = 0;
  for (const c of active) {
    if (inPair.has(c.id)) continue;
    const v = valueOf(c);
    if (typeof v === "number") { any = true; total += v; }
  }
  if (pair) {
    const v = bestLeast(valueOf(pair[0]), valueOf(pair[1]));
    if (v != null) { any = true; total += v; }
  }
  return any ? round2(total) : null;
}

/** "Best of (Mid I, Mid II) × 0.8 + Least × 0.2" for a header, or "" under ADD. */
export function midCombineFormula(components: readonly Comp[], rule: unknown): string {
  const pair = midPair(components, rule);
  if (!pair) return "";
  const a = pair[0].name || "Mid I", b = pair[1].name || "Mid II";
  return `Best of (${a}, ${b}) × 0.8 + Least × 0.2`;
}

/** Keep `combineAs` only under BEST_80_20 (a saved component never carries a stale mark). */
export function cleanCombineAs(c: { combineAs?: unknown }, rule: unknown): { combineAs?: 1 | 2 } {
  return ruleOf(rule) === "BEST_80_20" && (c.combineAs === 1 || c.combineAs === 2) ? { combineAs: c.combineAs } : {};
}
