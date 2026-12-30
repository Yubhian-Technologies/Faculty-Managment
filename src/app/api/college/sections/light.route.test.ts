import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// `light=1` (screens that never read studentCount) must give the same sections, only without the counts.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: "p1", role: "PRINCIPAL" }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => ({}) }));

import { GET } from "./route";

const get = async (qs: string) => (await (await GET(new Request(`http://localhost/api/college/sections${qs}`))).json()) as { sections: Record<string, unknown>[] };

describe("sections light=1", () => {
  it("differs from the full answer only in studentCount", async () => {
    h.db = new FakeFirestore({
      "colleges/c1/sections/a": { name: "A", department: "CSE", year: 2, studentCount: 99 },
      "colleges/c1/students/s1": { name: "X", department: "CSE", section: "A", year: 2 },
    });
    const full = (await get("")).sections;
    const light = (await get("?light=1")).sections;
    expect(full[0].studentCount).toBe(1);
    expect(light[0]).not.toHaveProperty("studentCount");
    expect(light).toEqual(full.map((s) => { const copy = { ...s }; delete copy.studentCount; return copy; }));
  });

  it("is asked for only by files that never read studentCount", () => {
    const root = join(process.cwd(), "src");
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) && !/\.test\./.test(p) ? [p] : [];
    });
    const offenders = ["app/(dashboard)", "components", "hooks"].flatMap((d) => walk(join(root, d))).filter((p) => {
      const text = readFileSync(p, "utf8");
      // Sub-Departments names its own computed tally studentCount; it takes it from the students groups, not from sections.
      if (p.replace(/\\/g, "/").endsWith("hod/settings/sub-departments/page.tsx")) return false;
      return /college\/sections\?[^"'`]*light=1/.test(text) && text.includes("studentCount");
    });
    expect(offenders).toEqual([]);
  });
});
