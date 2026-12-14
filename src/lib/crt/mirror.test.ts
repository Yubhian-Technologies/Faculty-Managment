import { describe, expect, it } from "vitest";
import { buildMirrorSession, decideMirror, isCrtId } from "./mirror";

const theory = { isPast: false, subjectType: "THEORY" };
const entry = (id: string, status: "PRESENT" | "ABSENT" | null) => ({ studentId: id, rollNumber: id, name: id, status });

describe("decideMirror", () => {
  it("mirrors into a theory subject with no session yet, or an untouched draft", () => {
    expect(decideMirror(true, theory, null).mirror).toBe(true);
    expect(decideMirror(true, theory, { status: "DRAFT", entries: [entry("a", null)] }).mirror).toBe(true);
  });
  it("never overwrites a submitted session or a draft with marks", () => {
    expect(decideMirror(true, theory, { status: "SUBMITTED", entries: [] }).mirror).toBe(false);
    expect(decideMirror(true, theory, { status: "DRAFT", entries: [entry("a", "PRESENT")] }).mirror).toBe(false);
  });
  it("records CRT alone when told to, or when the subject is a lab / elective / counselling / gone", () => {
    expect(decideMirror(false, theory, null).mirror).toBe(false);
    expect(decideMirror(true, { ...theory, subjectType: "PRACTICAL" }, null).mirror).toBe(false);
    expect(decideMirror(true, { ...theory, counselling: true }, null).mirror).toBe(false);
    expect(decideMirror(true, { ...theory, electiveBatch: "B1" }, null).mirror).toBe(false);
    expect(decideMirror(true, { ...theory, isPast: true }, null).mirror).toBe(false);
    expect(decideMirror(true, null, null).mirror).toBe(false);
  });
});

describe("buildMirrorSession", () => {
  it("copies the marks onto the subject, owned by the subject faculty, topic CRT", () => {
    const m = buildMirrorSession({
      crtSessionId: "crt_s_i_2026-12-14_3",
      crt: { collegeId: "c1", department: "CSE", sectionId: "sec1", sectionName: "A", year: 2, semester: 1, academicYear: "2026-27", date: "2026-12-14", periodNumber: 3,
        entries: [entry("a", "PRESENT"), entry("b", "ABSENT")] } as never,
      hostAssignmentId: "a1", host: { subjectId: "maths", subjectName: "Maths", subjectCode: "M1", facultyName: "Ann" },
      hostFacultyUid: "uAnn", crtMarkerName: "Lab Asst", now: new Date("2026-12-14T05:00:00Z"),
    });
    expect(m).toMatchObject({ assignmentId: "a1", subjectId: "maths", facultyId: "uAnn", status: "SUBMITTED", totalStudents: 2, presentCount: 1, classNotes: "CRT", mirroredFrom: "crt_s_i_2026-12-14_3" });
    expect(m.entries.map((e) => e.status)).toEqual(["PRESENT", "ABSENT"]);
  });
  it("tells CRT ids apart", () => {
    expect(isCrtId("crt_sec1_i1_2026-12-14_3")).toBe(true);
    expect(isCrtId("abc_2026-12-14_3")).toBe(false);
  });
});
