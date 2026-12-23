import { describe, expect, it, beforeAll } from "vitest";
import { initializeApp, getApps } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { ADJUSTMENT_PAGE, listForDepartments, listMine } from "./server";

// The paged class adjustment lists on a real Firestore (emulator only).
const emulated = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `paging-${Date.now()}`;
const dayFromToday = (n: number) => {
  const d = new Date(`${istDateKey()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

describe.skipIf(!emulated)("class adjustment paging", () => {
  let db: Firestore;
  beforeAll(async () => {
    if (!getApps().length) initializeApp({ projectId: "demo-ys" });
    db = getFirestore();
    const col = db.collection("colleges").doc(C).collection("classAdjustments");
    // Two upcoming, then 25 past - several on one date, so the cursor has to break ties.
    const offsets = [3, 0, ...Array.from({ length: 25 }, (_, i) => -1 - Math.floor(i / 3))];
    await Promise.all(offsets.map((n, i) => col.doc(`a${String(i).padStart(2, "0")}`).set({
      date: dayFromToday(n), facultyIds: ["f1"], departmentNames: ["CSE"], legs: [], createdAt: new Date(),
    })));
  });

  for (const [name, read] of [
    ["mine", (before?: string) => listMine(db, C, "f1", before)],
    ["department", (before?: string) => listForDepartments(db, C, ["CSE"], before)],
  ] as const) {
    it(`${name}: upcoming with the first page, then past in pages, each record once`, async () => {
      const first = await read();
      expect(first.rows).toHaveLength(2 + ADJUSTMENT_PAGE);
      const all = [...first.rows];
      for (let next = first.next; next; ) {
        const page = await read(next);
        expect(page.rows.length).toBeLessThanOrEqual(ADJUSTMENT_PAGE);
        all.push(...page.rows);
        next = page.next;
      }
      expect(new Set(all.map((r) => r.id)).size).toBe(27);
      expect(all).toHaveLength(27);
      expect(all.map((r) => r.date)).toEqual([...all.map((r) => r.date)].sort().reverse());
    });
  }
});
