import { beforeEach, describe, expect, it } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { profileViewerOf } from "./access";
import { loadStudentProfile } from "./assemble";
import { createVerification, readVerification } from "./verify";
import { yearSem } from "@/lib/pdf/studentProfileTemplate";
import type { StudentRecord } from "@/types";

describe("who may download a student profile", () => {
  const yes = async () => true, no = async () => false;
  it("Principal / VP / College Admin and T&P / Placement: any student", async () => {
    expect(await profileViewerOf(["PRINCIPAL"], false, no)).toBe("LEADERSHIP");
    expect(await profileViewerOf(["COLLEGE_ADMIN"], false, no)).toBe("LEADERSHIP");
    expect(await profileViewerOf(["VICE_PRINCIPAL"], false, no)).toBe("LEADERSHIP");
    expect(await profileViewerOf(["T_AND_P"], false, no)).toBe("PLACEMENT");
    expect(await profileViewerOf(["PLACEMENT_DEPT"], false, no)).toBe("PLACEMENT");
  });
  it("HOD (and Department Office) only for their students; the mentor only for their mentee", async () => {
    expect(await profileViewerOf(["HOD"], false, yes)).toBe("HOD");
    expect(await profileViewerOf(["DEPARTMENT_OFFICE"], false, yes)).toBe("HOD");
    expect(await profileViewerOf(["HOD"], false, no)).toBeNull();
    expect(await profileViewerOf(["HOD"], true, no)).toBe("MENTOR");
    expect(await profileViewerOf(["PANEL_MEMBER"], true, no)).toBe("MENTOR");
    expect(await profileViewerOf(["PANEL_MEMBER"], false, yes)).toBeNull();
    expect(await profileViewerOf(["COLLEGE_OFFICE"], false, no)).toBeNull();
  });
});

describe("the profile", () => {
  let fake: FakeFirestore;
  const C = "c1";
  const student = {
    id: "s1", uid: "u1", collegeId: C, name: "K. Anjali", rollNumber: "26BV1A05A1", department: "CSE", section: "A", year: 2, status: "REGULAR",
    course: "B.Tech", batch: "2025-2029", mentorUid: "m1", mentorName: "Dr. Mentor", fatherName: "K. Ramesh", fatherContactNo: "9876543210",
    aadharNo: "123456789012", bankAccountNo: "62345671234",
  } as unknown as StudentRecord & { id: string; uid: string };

  beforeEach(async () => {
    fake = new FakeFirestore({ latencyMs: 0 });
    const db = asFirestore(fake);
    const col = db.collection("colleges").doc(C);
    await col.collection("students").doc("s1").set(student);
    const entries = col.collection("students").doc("s1").collection("mentoringEntries");
    await entries.doc("e1").set({ section: "internships", semester: null, values: { organization: "Acme Labs", fromDate: "2026-05-01" } });
    await entries.doc("e2").set({ section: "healthRecord", semester: null, values: { text: "private" } });
    await entries.doc("e3").set({ section: "meetings", semester: 3, values: { notes: "private meeting notes" } });
    await col.collection("issuedCertificates").doc("i1").set({ studentId: "s1", certificateNumber: "BON/2026/1", typeName: "Bonafide", issuedAt: "2026-11-02T05:00:00.000Z" });
    await col.collection("studentFees").doc("2026-27__s1").set({ id: "2026-27__s1", studentId: "s1", academicYear: "2026-27", gross: 100000, concessionTotal: 5000, govtShare: 0, studentShare: 95000, paid: 60000, balance: 35000, status: "OPEN", funding: "NFR", instalments: [], plan: [] });
  });

  it("holds every section, the mentor's internship entry, certificates and fees - and nothing private", async () => {
    const p = await loadStudentProfile(asFirestore(fake), C, student);
    expect(p.student).toMatchObject({ name: "K. Anjali", rollNumber: "26BV1A05A1", course: "B.Tech", mentorName: "Dr. Mentor" });
    const allValues = JSON.stringify(p);
    expect(allValues).toContain("K. Ramesh");
    expect(allValues).not.toContain("123456789012"); // Aadhar
    expect(allValues).not.toContain("62345671234"); // bank account
    expect(allValues).not.toContain("private");
    expect(p.mentoring.meetings).toBe(1);
    expect(p.mentoring.sections.map((s) => s.title)).toEqual(["Internship / industrial training"]);
    expect(p.certificates).toEqual([{ number: "BON/2026/1", type: "Bonafide", issuedAt: "2026-11-02T05:00:00.000Z", revoked: false }]);
    expect(p.fees.accounts[0]).toMatchObject({ academicYear: "2026-27", paid: 60000, balance: 35000 });
    expect(p.missing).toEqual([]);
  });
});

describe("QR verification", () => {
  it("stores the printed facts and reads back only those; unknown or bad codes are null", async () => {
    const db = asFirestore(new FakeFirestore({ latencyMs: 0 }));
    const code = await createVerification(db, {
      collegeId: "c1", studentId: "s1", collegeName: "Test College", name: "K. Anjali", rollNumber: "R1", course: "B.Tech", branch: "CSE",
      year: 2, cgpa: 8.12, issuedAt: "2026-12-09T05:00:00.000Z", issuedByName: "HOD", issuedByRole: "HOD",
    });
    expect(code).toMatch(/^[A-Z0-9]{10}$/);
    const v = await readVerification(db, code);
    expect(v).toMatchObject({ name: "K. Anjali", cgpa: 8.12, collegeName: "Test College" });
    expect(v).not.toHaveProperty("studentId");
    expect(await readVerification(db, "NOPE")).toBeNull();
    expect(await readVerification(db, "ABCDEFGHJK")).toBeNull();
  });
});

describe("year / semester label", () => {
  it("writes I Year / I Sem from the course semester, the year and its place when known", () => {
    expect(yearSem(1)).toBe("I Year / I Sem");
    expect(yearSem(4)).toBe("II Year / II Sem");
    expect(yearSem(5, 3)).toBe("III Year / I Sem");
    expect(yearSem(7, 4, 1)).toBe("IV Year / I Sem");
    expect(yearSem(null, 2)).toBe("II Year");
  });
});
