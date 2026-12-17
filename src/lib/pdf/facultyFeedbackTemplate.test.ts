import { describe, expect, it } from "vitest";
import { getFacultyFeedbackHTML } from "./facultyFeedbackTemplate";
import { VISHNU_LOGO_URL } from "./logo";
import type { FeedbackTargetSummary } from "@/types/subjectFeedback";

const summary = {
  academicYear: "2025-2026", responses: 71, score: 98,
  target: { facultyName: "Ms. N. <Silpa>", department: "CSE", subjectName: "Machine Learning", sectionName: "CSE-B", year: 3, semester: 2, courseName: "B.Tech", strength: 71 },
  categories: [{ name: "Planning & Organization", score: 98 }],
  questions: [{ id: "q1", text: "Planning and Arranging the Subjects", category: "Planning & Organization", score: 99 }],
} as unknown as FeedbackTargetSummary;

describe("faculty feedback report", () => {
  it("prints the class, the scores out of 100 and how many students answered", () => {
    const html = getFacultyFeedbackHTML({ summary, date: "2026-04-21", college: { name: "Shri Vishnu" } });
    for (const text of ["FEEDBACK ON FACULTY BY STUDENTS", "III B.Tech - II SEM", "21/04/2026", "2025-2026", "A. PLANNING &amp; ORGANIZATION",
      "Planning and Arranging the Subjects", "RESULTS", "TOTAL RESPONSE FROM STUDENTS", "71 / 71", "Ms. N. &lt;Silpa&gt;"]) {
      expect(html, text).toContain(text);
    }
    expect(html).not.toContain("<Silpa>");
  });
  it("always carries a logo: the college's own, else the Vishnu logo", () => {
    const own = "https://firebasestorage.googleapis.com/v0/b/x/o/logo.png?alt=media";
    const render = (logoUrl?: string) => getFacultyFeedbackHTML({ summary, date: "2026-04-21", college: { name: "VIT", logoUrl } });
    expect(render(own)).toContain(`<img src="${own}"`);
    expect(render(undefined)).toContain(`<img src="${VISHNU_LOGO_URL}"`);
  });
});
