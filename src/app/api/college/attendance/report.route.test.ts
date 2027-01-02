import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  role: "PRINCIPAL" as string,
  uid: "principal1",
}));

vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: h.role }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({
    departmentName: "IT",
    departmentId: "d-it",
    ownDepartmentNames: ["IT"],
    ownDepartmentIds: ["d-it"],
    childDepartmentNames: [],
    childDepartmentIds: [],
    managedDepartmentNames: [],
    managedDepartmentIds: [],
  }),
}));
vi.mock("@/lib/attendance/closeMissedCheckouts", () => ({
  closeMissedCheckouts: async () => {},
  toAttendanceDate: (v: unknown) => (v instanceof Date ? v : v ? new Date(String(v)) : null),
}));
vi.mock("@/lib/attendance/dateKeys", () => ({
  attendanceDateKeysReady: async () => false,
}));
vi.mock("@/lib/faculty/facultyOrder", () => ({
  arrangeFacultyRows: async (_db: unknown, _cid: string, rows: unknown[]) => rows,
}));
vi.mock("@/lib/roles/findUsersByRoles", () => ({
  findUsersByRoles: async (db: FakeFirestore, collegeId: string) => {
    const users = db.collection("colleges").doc(collegeId).collection("users");
    const [byPrimary, bySeat] = await Promise.all([
      users.where("role", "==", "HOD").get(),
      users.where("seatRoles", "array-contains", "HOD").get(),
    ]);
    const seen = new Set<string>();
    const out: typeof byPrimary.docs = [];
    for (const d of [...byPrimary.docs, ...bySeat.docs]) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      if ((d.data() as { isActive?: boolean }).isActive === false) continue;
      out.push(d);
    }
    return out;
  },
}));

import { GET } from "./report/route";

describe("GET /api/college/attendance/report - seat-holding HODs", () => {
  beforeEach(() => {
    h.db = new FakeFirestore({
      "colleges/c1/users/srilakshmi": {
        name: "Sri Lakshmi",
        role: "PANEL_MEMBER",
        seatRoles: ["HOD"],
        department: "IT",
        departments: ["IT"],
      },
      "colleges/c1/facultyMembers/fm-sri": {
        userUid: "srilakshmi",
        department: "IT",
        faceEmbedding: [0.1, 0.2],
      },
      "colleges/c1/users/fac1": {
        name: "Dr. Rao",
        role: "PANEL_MEMBER",
        department: "IT",
      },
      "colleges/c1/facultyMembers/fm-rao": {
        userUid: "fac1",
        department: "IT",
        faceEmbedding: [0.3, 0.4],
      },
      "colleges/c1/users/legacyHod": {
        name: "Legacy CSE HOD",
        role: "HOD",
        department: "CSE",
        faceEmbedding: [0.5, 0.6],
      },
      "colleges/c1/roleSeats/seat-it": {
        role: "HOD",
        departmentId: "d-it",
        departmentName: "IT",
        holderUid: "srilakshmi",
        holderName: "Sri Lakshmi",
        isActive: true,
      },
    });
  });

  it("shows a faculty member holding an HOD seat under HOD (not duplicated in Faculty) in the college-wide report", async () => {
    h.role = "PRINCIPAL";
    h.uid = "principal1";

    const res = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-12&scope=college"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      roster: { uid: string; name: string; role: string; department: string; departments?: string[]; registered: boolean }[];
    };

    const sriEntries = data.roster.filter((r) => r.uid === "srilakshmi");
    expect(sriEntries).toHaveLength(1);
    expect(sriEntries[0]).toMatchObject({
      uid: "srilakshmi",
      name: "Sri Lakshmi",
      role: "HOD",
      departments: ["IT"],
      registered: true,
    });

    const hods = data.roster.filter((r) => r.role === "HOD");
    expect(hods.map((x) => x.uid).sort()).toEqual(["legacyHod", "srilakshmi"]);

    const faculty = data.roster.filter((r) => r.role === "PANEL_MEMBER");
    expect(faculty.map((x) => x.uid)).toEqual(["fac1"]);
  });

  it("includes an HOD seat holder from roleSeats even if seatRoles/departments were absent on their user doc", async () => {
    h.db.docs.set("colleges/c1/users/srilakshmi", {
      name: "Sri Lakshmi",
      role: "PANEL_MEMBER",
      department: "CSE",
    });
    h.role = "PRINCIPAL";
    h.uid = "principal1";

    const res = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-12&scope=college"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      roster: { uid: string; role: string; departments?: string[] }[];
    };
    const sri = data.roster.find((r) => r.uid === "srilakshmi");
    expect(sri?.role).toBe("HOD");
    expect(sri?.departments).toContain("IT");
  });

  it("still lists IT faculty (including Sri Lakshmi) when viewed as HOD of IT", async () => {
    h.role = "HOD";
    h.uid = "srilakshmi";

    const res = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-12"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { roster: { uid: string; role: string }[] };
    expect(data.roster.map((r) => r.uid).sort()).toEqual(["fac1", "srilakshmi"]);
    expect(data.roster.every((r) => r.role === "PANEL_MEMBER")).toBe(true);
  });

  it("leaves out faculty whose record is not Active / Retainership, HODs included", async () => {
    h.role = "PRINCIPAL";
    h.uid = "principal1";
    h.db.docs.set("colleges/c1/facultyMembers/fm-rao", { userUid: "fac1", department: "IT", status: "INACTIVE" });
    h.db.docs.set("colleges/c1/facultyMembers/fm-sri", { userUid: "srilakshmi", department: "IT", status: "ON_LEAVE" });

    const res = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-12&scope=college"));
    const data = (await res.json()) as { roster: { uid: string }[] };
    expect(data.roster.map((r) => r.uid)).toEqual(["legacyHod"]);
  });

  it("attaches leaveTypeCode and leaveTypeLabel when a faculty member is on approved leave", async () => {
    h.role = "VICE_PRINCIPAL";
    h.uid = "vp1";
    h.db.docs.set("colleges/c1/attendanceRecords/fac1_2026-12-12", {
      collegeId: "c1",
      facultyId: "fac1",
      department: "IT",
      date: new Date("2026-12-12T00:00:00+05:30"),
      status: "ON_LEAVE",
      leaveApplicationId: "leave-1",
    });
    h.db.docs.set("colleges/c1/leaveRequests/leave-1", {
      collegeId: "c1",
      uid: "fac1",
      status: "APPROVED",
      leaveTypeCode: "CL",
      fromDate: new Date("2026-12-12T00:00:00+05:30"),
      toDate: new Date("2026-12-12T00:00:00+05:30"),
    });

    const res = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-12&scope=college"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { roster: { uid: string; status: string; leaveTypeCode?: string | null; leaveTypeLabel?: string | null }[] };
    const fac = data.roster.find((r) => r.uid === "fac1");
    expect(fac?.status).toBe("ON_LEAVE");
    expect(fac?.leaveTypeCode).toBe("CL");
    expect(fac?.leaveTypeLabel).toBe("Casual Leave");
  });

  it("marks all faculty as HOLIDAY on a declared holiday (IST midnight) and handles branch-scoped / students-only holidays", async () => {
    h.role = "PRINCIPAL";
    h.uid = "principal1";
    // IT-only holiday on 2026-12-12 saved at IST midnight (2026-12-11T18:30:00Z)
    h.db.docs.set("colleges/c1/holidays/hol-it", {
      date: new Date("2026-12-12T00:00:00+05:30"),
      name: "IT Fest",
      appliesTo: "BOTH",
      departments: ["IT"],
    });
    // Students-only holiday should NOT excuse faculty
    h.db.docs.set("colleges/c1/holidays/hol-stu", {
      date: new Date("2026-12-14T00:00:00+05:30"),
      name: "Study Holiday",
      appliesTo: "STUDENTS",
    });

    const resScoped = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-12&scope=college"));
    expect(resScoped.status).toBe(200);
    const d1 = (await resScoped.json()) as { roster: { uid: string; status: string; remarks?: string | null }[] };
    expect(d1.roster.find((r) => r.uid === "fac1")).toMatchObject({ status: "HOLIDAY", remarks: "IT Fest" });
    expect(d1.roster.find((r) => r.uid === "legacyHod")?.status).not.toBe("HOLIDAY");

    const resStudentsOnly = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-14&scope=college"));
    expect(resStudentsOnly.status).toBe(200);
    const d2 = (await resStudentsOnly.json()) as { roster: { uid: string; status: string }[] };
    expect(d2.roster.every((r) => r.status !== "HOLIDAY")).toBe(true);
  });

  it("marks Sunday as WEEKEND unless overridden by workingDays", async () => {
    h.role = "PRINCIPAL";
    h.uid = "principal1";
    // 2026-12-20 is Sunday
    const res = await GET(new Request("http://localhost/api/college/attendance/report?date=2026-12-20&scope=college"));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { roster: { uid: string; status: string; remarks?: string | null }[] };
    expect(data.roster.every((r) => r.status === "WEEKEND" && r.remarks === "Sunday")).toBe(true);
  });
});

describe("GET /api/college/attendance/report?scope=library", () => {
  beforeEach(() => {
    h.role = "PRINCIPAL";
    h.db = new FakeFirestore({
      "colleges/c1/users/fac1": { name: "Dr. Rao", role: "PANEL_MEMBER", department: "IT" },
      "colleges/c1/users/lib1": { name: "Yenni", role: "COLLEGE_STAFF", department: "Library" },
      "colleges/c1/users/off1": { name: "Office Staff", role: "COLLEGE_STAFF", department: "College Office" },
    });
  });

  it("lists the Library staff only for a College Admin on the Library screens", async () => {
    const res = await GET(new Request("http://localhost/x?scope=library"));
    expect(((await res.json()) as { roster: { uid: string }[] }).roster.map((r) => r.uid)).toEqual(["lib1"]);
  });
});
