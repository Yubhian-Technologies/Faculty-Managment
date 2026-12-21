import { beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, withDraft, writeDraft, type MarkDraft } from "./markDraft";

const draft: MarkDraft = { date: "2026-12-21", openKey: "g|1|3", mode: "ABSENTEES", marks: { a: "ABSENT", gone: "ABSENT", duty: "ABSENT" } };

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); },
  });
});

describe("elective mark draft", () => {
  it("survives a reload for the same person and day only, and can be cleared", () => {
    writeDraft("u1", draft);
    expect(readDraft("u1", "2026-12-21")).toEqual(draft);
    expect(readDraft("u2", "2026-12-21")).toBeNull();
    expect(readDraft("u1", "2026-12-22")).toBeNull();
    writeDraft("u1", null);
    expect(readDraft("u1", "2026-12-21")).toBeNull();
  });

  it("restores unsaved ticks over the loaded list, for that batch's markable students only", () => {
    const loaded = { a: "PRESENT", b: "PRESENT" } as const;
    const students = [{ id: "a" }, { id: "b" }, { id: "duty", onDuty: true }];
    expect(withDraft(loaded, students, draft, "g|1|3")).toEqual({ a: "ABSENT", b: "PRESENT" });
    expect(withDraft(loaded, students, draft, "g|2|3")).toEqual(loaded);
  });
});
