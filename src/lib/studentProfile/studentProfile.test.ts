import { beforeEach, describe, expect, it } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { profileViewerOf } from "./access";
import { loadStudentProfile } from "./assemble";
import { createVerification, readVerification } from "./verify";
import { categoryLabel, feeDues, studentProfileHTML, wholePct, yearSem } from "@/lib/pdf/studentProfileTemplate";
import { cgpaStanding } from "./standing";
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
    await col.collection("studentFees").doc("2026-27__s1").set({ id: "2026-27__s1", studentId: "s1", academicYear: "2026-27", gross: 100000, concessionTotal: 5000, govtShare: 0, studentShare: 95000, paid: 60000, balance: 35000, status: "OPEN", category: "A", funding: "NFR", instalments: [], plan: [] });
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
    expect(p.fees.accounts[0]).toMatchObject({ academicYear: "2026-27", category: "A", paid: 60000, balance: 35000 });
    expect(p.student.feeCategory).toEqual({ category: "A", funding: "NFR" });
    expect(p.student.hosteller).toBe(false);
    expect(p.missing).toEqual([]);
  });
});

describe("at a glance", () => {
  const base = {
    generatedAt: "2026-12-24T05:00:00.000Z",
    student: { id: "s1", name: "K. Anjali", rollNumber: "R1", course: "B.Tech", department: "CSE", secondaryDepartment: null, year: 2, section: "A", batch: "", regulation: "", status: "REGULAR", photoUrl: null, mentorName: null, hosteller: true, feeCategory: { category: "A", funding: "FR" } },
    personal: [], results: null, internal: null, cie: [],
    attendance: { semesters: [], current: { scope: { label: "Semester 3" }, total: { held: 100, attended: 98, percent: 98 }, subjects: [] } },
    lifecycle: [], mentoring: { mentorName: null, meetings: 0, sections: [] }, certificates: [], permissions: { total: 0, recent: [] }, fees: { standing: "", accounts: [] }, missing: [],
  } as unknown as Parameters<typeof studentProfileHTML>[0]["profile"];
  const html = (p: typeof base) => studentProfileHTML({ profile: p, college: { name: "C", logoUrl: null }, issuedBy: { name: "H", role: "HOD" }, verification: { code: "X", url: "https://x/v/X" } });
  const glance = (p: typeof base) => html(p).split('<div class="glance">')[1].split("</div></div>\n")[0];

  it("category as CAT-A(FR) / CAT-A(NFR) / CAT-B(MGT) / CAT-A(SPOT), in a red Hosteller or blue Day Scholar box, then attendance, CGPA, backlogs, fee", () => {
    expect(categoryLabel({ category: "A", funding: "FR" })).toBe("CAT-A(FR)");
    expect(categoryLabel({ category: "A", funding: "NFR" })).toBe("CAT-A(NFR)");
    expect(categoryLabel({ category: "A", funding: null })).toBe("CAT-A");
    expect(categoryLabel({ category: "B", funding: "NFR" })).toBe("CAT-B(MGT)");
    expect(categoryLabel({ category: "SPOT", funding: "NFR" })).toBe("CAT-A(SPOT)");
    expect(categoryLabel(null)).toBe("-");
    const g = glance(base);
    expect(g).toContain("CAT-A(FR)");
    expect(g).toContain('<div class="g ghostel">');
    expect(g).toContain('<div class="gh">Hosteller</div>');
    const day = glance({ ...base, student: { ...base.student, hosteller: false } });
    expect(day).toContain('<div class="g gday">');
    expect(day).toContain('<div class="gh">Day Scholar</div>');
    const order = ["Category", "Attendance", "CGPA", "Active Backlogs", "Fee Balance"].map((k) => g.indexOf(`<div class="gk">${k}</div>`));
    expect(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1]))).toBe(true);
    expect(g).toContain("No fee raised");
    expect(g).toContain("98%");
    expect(g).not.toContain("98.00%");
  });

  it("fee balance: the total still owed; for FR split into the student's due and what the government has not released", () => {
    const acct = (balance: number, fr: { status: string; released: number; pending: number } | null) => ({ academicYear: "2026-27", category: "A", gross: 100000, concession: 0, government: fr ? 60000 : 0, studentShare: 40000, paid: 0, balance, status: "OPEN", funding: fr ? "FR" : "NFR", fr });
    expect(feeDues([])).toBeNull();
    expect(feeDues([acct(15000, { status: "PARTIALLY_RELEASED", released: 35000, pending: 25000 })] as never)).toEqual({ total: 40000, student: 15000, frPending: 25000, hasFr: true });
    const fr = glance({ ...base, fees: { standing: "", accounts: [acct(15000, { status: "PARTIALLY_RELEASED", released: 35000, pending: 25000 })] } } as never);
    expect(fr).toContain("Rs. 40,000");
    expect(fr).toContain("<span>Student Due</span><b class=\"bad\">Rs. 15,000</b>");
    expect(fr).toContain("<span>FR Not Released</span><b class=\"bad\">Rs. 25,000</b>");
    const nfr = glance({ ...base, fees: { standing: "", accounts: [acct(8000, null)] } } as never);
    expect(nfr).toContain("Rs. 8,000");
    expect(nfr).not.toContain("FR Not Released");
  });

  it("attendance is a whole percent rounded down, so a shortage never reads as 75%", () => {
    expect(wholePct(98)).toBe("98%");
    expect(wholePct(97.6)).toBe("97%");
    expect(wholePct(74.99)).toBe("74%");
    expect(wholePct(null)).toBe("-");
  });

  it("CGPA is the latest semester's; withheld there prints Withheld, never an older semester's figure", () => {
    const sem = (semester: number, cgpa: number | null, cgpaWithheld = false) => ({ semester, year: Math.ceil(semester / 2), academicYear: "", subjects: [], sgpa: cgpa, sgpaWithheld: cgpaWithheld, cgpa, cgpaWithheld, backlogs: [] });
    const ok = { results: { semesters: [sem(1, 7.9), sem(2, 8.1)], backlogs: [], decimals: 2 } } as unknown as typeof base;
    expect(cgpaStanding(ok)).toMatchObject({ cgpa: 8.1, withheld: false, semester: 2 });
    expect(glance({ ...base, ...ok })).toContain("8.10");
    const held = { results: { semesters: [sem(1, 7.9), sem(2, null, true)], backlogs: ["CS201", "MA201"], decimals: 2 } } as unknown as typeof base;
    expect(cgpaStanding(held)).toMatchObject({ cgpa: null, withheld: true });
    const g = glance({ ...base, ...held });
    expect(g).toContain("Withheld");
    expect(g).not.toContain("7.90");
    expect(g).toContain('<span class="bad">2</span>');
    expect(g).toContain("CS201, MA201");
    expect(cgpaStanding({ results: null })).toEqual({ cgpa: null, withheld: false, semester: null, year: null });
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
