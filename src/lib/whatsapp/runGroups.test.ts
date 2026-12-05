import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { groupKey, writeRunGroups } from "./server";

describe("who each automatic run messaged, class by class (HOD dashboard)", () => {
  it("one doc per class, students once each with masked numbers, findable by department + month", async () => {
    const db = new FakeFirestore();
    const g = { department: "CSE", year: 1, section: "A" };
    await writeRunGroups(db as never, "c1", "ABSENT_TODAY__2026-12-05", "ABSENT_TODAY", "2026-12-05", [
      { studentId: "s1", name: "A", rollNumber: "R1", to: "+919876543210", variables: [], group: g },
      { studentId: "s1", name: "A", rollNumber: "R1", to: "+919123456789", variables: [], group: g },
      { studentId: "s2", name: "B", rollNumber: "R2", to: "+919000000001", variables: [], group: { ...g, section: "B" } },
      { studentId: "s3", name: "C", rollNumber: "R3", to: "+919000000002", variables: [] },
    ]);
    const docs = (await db.collection("colleges/c1/whatsappRunGroups").where("deptMonth", "in", ["CSE|2026-12"]).get()).docs.map((d) => d.data() as Record<string, unknown>);
    expect(docs).toHaveLength(2);
    const a = docs.find((d) => groupKey(d as never) === "CSE|1|A")!;
    expect(a.count).toBe(1);
    expect((a.students as { to: string[] }[])[0].to).toEqual(["+XXXXXXXX3210", "+XXXXXXXX6789"]);
  });
});
