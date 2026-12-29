/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

// What the show detail route hands out about tickets: nobody gets the `code` field, and only the people who run the door get the id (= the QR text).
let role = "THEATRE_ADMIN";
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "x", collegeId: "c1", role }) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));
const CODE = "a".repeat(32);
const snap = (data: any, id: string) => ({ id, exists: true, data: () => data });
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => {
    const col = (name: string): any => ({
      doc: () => ({ get: async () => snap({ movieName: "Film" }, "show1"), collection: () => col("seats") }),
      where: () => col(name),
      get: async () => ({ docs: [snap({ seatId: "A1", status: "ACTIVE", code: CODE, studentUid: "u9", studentName: "Ravi", rollNumber: "R1" }, CODE)] }),
      count: () => ({ get: async () => ({ data: () => ({ count: 1 }) }) }),
    });
    return { collection: () => ({ doc: () => ({ collection: (n: string) => col(n) }) }) };
  },
}));

const { GET } = await import("./route");
const call = async () => ((await (await GET(new Request("http://x"), { params: Promise.resolve({ id: "show1" }) })).json()) as { tickets: Record<string, unknown>[] }).tickets[0];

describe("GET theatre show detail: ticket fields", () => {
  beforeEach(() => { role = "THEATRE_ADMIN"; });
  it("the Theatre Admin keeps the ticket id (needed to cancel) but never the code or the student's uid", async () => {
    const t = await call();
    expect(t.id).toBe(CODE);
    expect(t.code).toBeUndefined();
    expect(t.studentUid).toBeUndefined();
    expect(t.seatId).toBe("A1");
  });
  it.each(["PRINCIPAL", "VICE_PRINCIPAL"])("%s sees who sits where but nothing that works as a QR", async (r) => {
    role = r;
    const t = await call();
    expect(JSON.stringify(t)).not.toContain(CODE);
    expect(t.code).toBeUndefined();
    expect(t.seatId).toBe("A1");
    expect(t.studentName).toBe("Ravi");
  });
});
