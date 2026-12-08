import { describe, expect, it } from "vitest";
import { classifyHosteller, isUpdatable, parseHostellerAnswer, storedHosteller } from "./hostellerSync";

const row = (roll: string, answer: string) => ({ rowNumber: 2, roll, answer });
const one = (hosteller: unknown) => [{ id: "s1", hosteller }];

describe("hostellerSync", () => {
  it("reads Yes / No in common spellings and never guesses", () => {
    expect(parseHostellerAnswer(" YES ")).toBe(true);
    expect(parseHostellerAnswer("n")).toBe(false);
    expect(parseHostellerAnswer("Day Scholar")).toBe(false);
    expect(parseHostellerAnswer("maybe")).toBeUndefined();
    expect(parseHostellerAnswer("")).toBeUndefined();
    expect(storedHosteller(undefined)).toBeNull();
    expect(storedHosteller(true)).toBe(true);
  });

  it("matches, mismatches and unset", () => {
    expect(classifyHosteller(row("a1", "Yes"), one(true), new Set()).outcome).toBe("MATCH");
    expect(classifyHosteller(row("a1", "No"), one(true), new Set()).outcome).toBe("MISMATCH");
    expect(classifyHosteller(row("a1", "No"), one(undefined), new Set()).outcome).toBe("NOT_SET");
    expect(isUpdatable("MISMATCH") && isUpdatable("NOT_SET") && !isUpdatable("MATCH")).toBe(true);
  });

  it("flags problem rows", () => {
    const seen = new Set<string>();
    expect(classifyHosteller(row("", "Yes"), [], seen).outcome).toBe("BAD_ROLL");
    expect(classifyHosteller(row("a1", "x"), one(true), seen).outcome).toBe("BAD_ANSWER");
    expect(classifyHosteller(row("a2", "Yes"), [], seen).outcome).toBe("NOT_FOUND");
    expect(classifyHosteller(row("a3", "Yes"), [...one(true), { id: "s2", hosteller: true }], seen).outcome).toBe("AMBIGUOUS");
    expect(classifyHosteller(row("A2", "Yes"), [], seen).outcome).toBe("DUPLICATE_IN_FILE");
  });
});
