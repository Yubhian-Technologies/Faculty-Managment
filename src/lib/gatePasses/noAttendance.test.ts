import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A gate pass locks its periods ABSENT on the student's attendance while it is APPROVED - but the gate pass
// module itself never reaches into attendance, On Duty, the approvals engine or Student Permissions. The one
// bridge is src/lib/gatePassAttendance (a single blind write inside the pass's own transaction), and the only
// file here allowed to import it is wiring.ts, which builds the real dependencies. This reads the source and
// fails if either rule is ever broken.

const ROOTS = ["src/lib/gatePasses", "src/app/api/college/gate-passes", "src/components/gatePasses"];
// studentAttendance/classDay is allowed: it is the college calendar (holidays, Sundays), read-only, and holds no attendance marks.
const FORBIDDEN = /from\s+["']@\/lib\/(studentAttendance\/(?!classDay["'])|attendance\/(?!istTime["'])|approvals|studentPermissions)/;
const BRIDGE = /from\s+["']@\/lib\/gatePassAttendance\//;

function sources(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

const files = () => ROOTS.flatMap((r) => sources(path.join(process.cwd(), r)));
const rel = (f: string) => path.relative(process.cwd(), f).replace(/\\/g, "/");

describe("gate passes stay out of attendance", () => {
  it("imports nothing from attendance, On Duty, approvals or Student Permissions", () => {
    const offenders = files().filter((f) => FORBIDDEN.test(fs.readFileSync(f, "utf8"))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("reaches the attendance bridge from wiring.ts only", () => {
    const offenders = files().filter((f) => BRIDGE.test(fs.readFileSync(f, "utf8"))).map(rel);
    expect(offenders).toEqual(["src/lib/gatePasses/wiring.ts"]);
  });

  it("keeps the bridge to its one job: a blind write on the on-duty day document", () => {
    const bridge = fs.readFileSync(path.join(process.cwd(), "src/lib/gatePassAttendance/lockWriter.ts"), "utf8");
    expect(bridge).not.toMatch(/\.get\(|getAll\(|runTransaction|\.where\(/); // no reads, no transactions of its own
  });
});
