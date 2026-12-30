import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SECTION_MOVE_TYPE_COVERAGE } from "@/lib/sections/sectionRelocate";

// Guard: a stored type with `sectionId` beside a department, year or course field must be carried by a section move
// (lib/sections/sectionRelocate.ts) or be listed there as deliberately left alone, with the reason.

const TYPES_DIR = join(process.cwd(), "src", "types");

function typesToCover(): string[] {
  const fields = new Map<string, Set<string>>();
  for (const file of readdirSync(TYPES_DIR).filter((f) => f.endsWith(".ts"))) {
    let current: string | null = null;
    for (const line of readFileSync(join(TYPES_DIR, file), "utf8").split(/\r?\n/)) {
      const head = /^export (?:interface|type) (\w+)/.exec(line);
      if (head) current = head[1];
      const field = /^\s+(sectionId|department|departmentId|targetDepartmentId|year|courseId)\??\s*:/.exec(line);
      if (current && field) fields.set(current, (fields.get(current) ?? new Set()).add(field[1]));
    }
  }
  return [...fields].filter(([, f]) => f.has("sectionId") && f.size > 1).map(([name]) => name).sort();
}

describe("section move covers every record that copies the section's values", () => {
  it("finds the types (sanity)", () => {
    expect(typesToCover()).toContain("TimetableSlot");
  });

  it("every such type is moved or listed as left alone", () => {
    const missing = typesToCover().filter((t) => !(t in SECTION_MOVE_TYPE_COVERAGE));
    expect(missing, `Add these to SECTION_MOVE_TYPE_COVERAGE in lib/sections/sectionRelocate.ts (and to the move itself if stored): ${missing.join(", ")}`).toEqual([]);
  });
});
