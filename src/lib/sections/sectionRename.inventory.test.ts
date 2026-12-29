import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SECTION_NAME_TYPE_COVERAGE } from "@/lib/sections/sectionRename";

// Guard: every stored type that keeps a copy of a section's NAME (`sectionName`) must be carried by the section rename
// (lib/sections/sectionRename.ts), or be listed there as deliberately left alone with the reason. A new feature that
// stores `sectionName` and forgets the rename fails here - otherwise renaming a section would quietly lose its records.

const TYPES_DIR = join(process.cwd(), "src", "types");

function typesWithSectionName(): string[] {
  const out = new Set<string>();
  for (const file of readdirSync(TYPES_DIR).filter((f) => f.endsWith(".ts"))) {
    let current: string | null = null;
    for (const line of readFileSync(join(TYPES_DIR, file), "utf8").split(/\r?\n/)) {
      const head = /^export (?:interface|type) (\w+)/.exec(line);
      if (head) current = head[1];
      if (current && /^\s+sectionName\??\s*:/.test(line)) out.add(current);
    }
  }
  return [...out].sort();
}

describe("section rename covers every stored copy of the section name", () => {
  it("finds the types (sanity)", () => {
    expect(typesWithSectionName()).toContain("StudentAttendanceSession");
  });

  it("every type with a sectionName field is handled by the rename or listed as left alone", () => {
    const missing = typesWithSectionName().filter((t) => !(t in SECTION_NAME_TYPE_COVERAGE));
    expect(missing, `Add these to SECTION_NAME_TYPE_COVERAGE in lib/sections/sectionRename.ts (and to the rename itself if stored): ${missing.join(", ")}`).toEqual([]);
  });

  it("lists no type that no longer exists", () => {
    const present = new Set(typesWithSectionName());
    expect(Object.keys(SECTION_NAME_TYPE_COVERAGE).filter((t) => !present.has(t))).toEqual([]);
  });
});
