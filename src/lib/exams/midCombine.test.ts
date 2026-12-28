import { describe, expect, it } from "vitest";
import { bestLeast, breakdownTotal, cleanCombineAs, internalTotal, midCombineError, midCombineFormula, midPair, ruleOf } from "./midCombine";
import { checkMarksBreakdown } from "./marksBreakdown";

const comps = [
  { id: "m1", name: "M1", maxMarks: 30, isActive: true, combineAs: 1 as const },
  { id: "m2", name: "M2", maxMarks: 30, isActive: true, combineAs: 2 as const },
  { id: "as", name: "Assignment", maxMarks: 5, isActive: true },
  { id: "old", name: "Retired", maxMarks: 10, isActive: false },
];

describe("how the Mids count in the internal total", () => {
  it("adds every active component up under ADD (and with no rule saved)", () => {
    expect(ruleOf(undefined)).toBe("ADD");
    expect(midPair(comps, "ADD")).toBeNull();
    expect(breakdownTotal(comps, undefined)).toBe(65);
    expect(internalTotal(comps, "ADD", (c) => ({ m1: 20, m2: 25, as: 4 } as Record<string, number>)[c.id])).toBe(49);
    expect(midCombineFormula(comps, "ADD")).toBe("");
  });

  it("takes Best x 0.8 + Least x 0.2 of Mid I / Mid II, adds the rest, and counts the pair once in the maximum", () => {
    expect(midPair(comps, "BEST_80_20")?.map((c) => c.id)).toEqual(["m1", "m2"]);
    expect(breakdownTotal(comps, "BEST_80_20")).toBe(35);
    expect(bestLeast(20, 25)).toBe(24);
    expect(bestLeast(25, 20)).toBe(24);
    expect(bestLeast(null, 25)).toBe(20);
    expect(bestLeast(null, null)).toBeNull();
    expect(internalTotal(comps, "BEST_80_20", (c) => ({ m1: 20, m2: 25, as: 4 } as Record<string, number>)[c.id])).toBe(28);
    expect(internalTotal(comps, "BEST_80_20", () => null)).toBeNull();
    expect(midCombineFormula(comps, "BEST_80_20")).toBe("Best of (M1, M2) × 0.8 + Least × 0.2");
  });

  it("needs exactly one Mid I and one Mid II with the same maximum", () => {
    expect(midCombineError(comps, "BEST_80_20")).toBeNull();
    expect(midCombineError(comps.map((c) => (c.id === "m2" ? { ...c, combineAs: undefined } : c)), "BEST_80_20")).toMatch(/Mid I and one as Mid II/);
    expect(midCombineError(comps.map((c) => (c.id === "m2" ? { ...c, maxMarks: 25 } : c)), "BEST_80_20")).toMatch(/same maximum/);
    expect(midCombineError([], "ADD")).toBeNull();
    expect(cleanCombineAs({ combineAs: 1 }, "ADD")).toEqual({});
    expect(cleanCombineAs({ combineAs: 2 }, "BEST_80_20")).toEqual({ combineAs: 2 });
  });

  it("checks a marks category's breakdown under the rule", () => {
    const body = { internalMaxMarks: 35, externalMaxMarks: 70, midCombine: "BEST_80_20", components: comps.filter((c) => c.isActive) };
    const ok = checkMarksBreakdown(body);
    expect(ok.ok && ok.midCombine).toBe("BEST_80_20");
    expect(ok.ok && ok.components.map((c) => c.combineAs)).toEqual([1, 2, undefined]);
    expect(checkMarksBreakdown({ ...body, internalMaxMarks: 65 })).toMatchObject({ ok: false, error: expect.stringContaining("Current total: 35") });
    const plain = checkMarksBreakdown({ ...body, midCombine: undefined, internalMaxMarks: 65 });
    expect(plain.ok && plain.midCombine).toBe("ADD");
    expect(plain.ok && plain.components.some((c) => c.combineAs)).toBe(false);
  });
});
