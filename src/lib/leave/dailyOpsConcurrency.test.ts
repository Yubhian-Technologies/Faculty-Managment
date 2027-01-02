import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { CHANGED_MESSAGE, DocumentChangedError, updateIfUnchanged } from "@/lib/firestore/updateIfUnchanged";

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "h1", role: "HOD" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));

import { POST as correct } from "@/app/api/college/attendance/manual/route";
import { writeManualMark } from "@/lib/attendance/manualMark";
import { LATE_COUNTERS_COL, recordLateCheckIn } from "@/lib/leave/lateAttendancePenalty";

describe("daily operations: concurrent writes and dates", () => {
  it("writes against the version that was read, and reports a change as a conflict", async () => {
    const update = vi.fn().mockRejectedValue(Object.assign(new Error("FAILED_PRECONDITION"), { code: 9 }));
    const call = updateIfUnchanged({ update } as never, { updateTime: "t1" } as never, { a: 1 });
    await expect(call).rejects.toThrow(DocumentChangedError);
    await expect(call).rejects.toThrow(CHANGED_MESSAGE);
    expect(update).toHaveBeenCalledWith({ a: 1 }, { lastUpdateTime: "t1" });
  });

  it("refuses a person correcting their own attendance", async () => {
    h.db = new FakeFirestore({});
    const res = await correct(new Request("http://localhost/x", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ facultyId: "h1", date: "2026-12-28", checkIn: "09:00", reason: "Forgot" }),
    }));
    expect(res.status).toBe(403);
  });

  it("does not replace a check-in that landed after the record was read", async () => {
    const db = new FakeFirestore({ "colleges/c1/attendanceRecords/u1_2026-12-28": { checkIn: "08:55", source: "SELF" } });
    const collection = db.collection.bind(db);
    // The read sees no record, as it did before the person's own check-in committed.
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      const col = collection(name);
      const doc = col.doc.bind(col);
      col.doc = ((id: string) => {
        const ref = doc(id);
        const sub = ref.collection.bind(ref);
        ref.collection = (n: string) => {
          const inner = sub(n);
          const innerDoc = inner.doc.bind(inner);
          inner.doc = ((key: string) => {
            const r = innerDoc(key);
            if (n === "attendanceRecords") r.get = async () => ({ exists: false, data: () => undefined }) as never;
            return r;
          }) as typeof inner.doc;
          return inner;
        };
        return ref;
      }) as typeof col.doc;
      return col;
    });
    const result = await writeManualMark({
      db: db as never, collegeId: "c1", facultyId: "u1", target: { name: "A" },
      docDate: new Date("2026-12-27T18:30:00Z"), docSuffix: "2026-12-28", checkOut: "17:00", reason: "Left early",
      marker: { uid: "h1", name: "H", label: "Your HOD" }, attendancePath: "/panel/attendance",
    });
    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(db.get("colleges/c1/attendanceRecords/u1_2026-12-28")).toEqual({ checkIn: "08:55", source: "SELF" });
  });

  it("counts a late check-in on 01/01 in the new year, from IST midnight", async () => {
    const db = new FakeFirestore({});
    await recordLateCheckIn(db as never, "c1", "u1", "A", "CSE", new Date("2026-12-31T18:30:00Z"));
    expect((await LATE_COUNTERS_COL("c1", db as never).doc("u1_2027").get()).data()).toMatchObject({ count: 1 });
  });
});
