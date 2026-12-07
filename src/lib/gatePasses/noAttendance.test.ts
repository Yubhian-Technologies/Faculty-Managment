import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A gate pass never touches attendance or On Duty, and this module stays independent of the
// approvals engine and Student Permissions. This reads the source and fails if an import
// of any of those ever appears.

const ROOTS = ["src/lib/gatePasses", "src/app/api/college/gate-passes", "src/components/gatePasses"];
// studentAttendance/classDay is allowed: it is the college calendar (holidays, Sundays), read-only, and holds no attendance marks.
const FORBIDDEN = /from\s+["']@\/lib\/(studentAttendance\/(?!classDay["'])|attendance\/(?!istTime["'])|approvals|studentPermissions)/;

function sources(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

describe("gate passes stay out of attendance", () => {
  it("imports nothing from attendance, On Duty, approvals or Student Permissions", () => {
    const offenders = ROOTS.flatMap((r) => sources(path.join(process.cwd(), r)))
      .filter((f) => FORBIDDEN.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(process.cwd(), f));
    expect(offenders).toEqual([]);
  });
});
