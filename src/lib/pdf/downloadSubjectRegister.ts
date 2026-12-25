"use client";

import type { RegisterSubject } from "@/components/attendance/FacultyPeriodRegisterTables";
import { toRoman, yearSemesterLabel } from "@/lib/academic/format";
import { renderMultiHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { registerBookDocument, registerBookPages, type RegisterBookInput } from "@/lib/pdf/subjectRegisterTemplate";
import { fileSafe, logoSrcOf, printHtml } from "@/lib/studentAttendance/sectionReportExport";
import { buildBook, onlyAbsentees } from "@/lib/studentAttendance/subjectRegisterBook";
import { dmy, formatDateTime } from "@/lib/utils";

// Turns one loaded subject of the period-wise register into the printed register book: a PDF (a page per sheet,
// A4 landscape) or the browser's print window (which can also save as PDF).

export interface RegisterBookContext {
  college: { name?: string; address?: string; logoUrl?: string } | null | undefined;
  /** The section as the page shows it, e.g. "CSE - A". */
  sectionLabel: string;
  /** Year of study when the subject's teaching assignment does not carry it. */
  year?: number | null;
  /** The login's own name, when the teaching assignment has none. */
  facultyName?: string;
  from: string;
  to: string;
  absentOnly?: boolean;
}

export function registerBookInput(sub: RegisterSubject, ctx: RegisterBookContext): RegisterBookInput {
  const meta = sub.meta;
  const year = meta?.year ?? ctx.year ?? null;
  const all = buildBook(sub.columns, sub.students);
  return {
    college: {
      name: ctx.college?.name || "College",
      ...(ctx.college?.address ? { address: ctx.college.address } : {}),
      logoSrc: logoSrcOf({ name: "", address: "", phone: "", logoUrl: ctx.college?.logoUrl ?? "" }),
    },
    subject: { name: sub.subjectName, ...(sub.subjectCode ? { code: sub.subjectCode } : {}) },
    // The server's "II B.Tech. CSE - A" / "II Year · I Semester"; the page's own labels only if it has none.
    classLabel: meta?.classLine || [year ? toRoman(year) : "", meta?.courseName ?? "", ctx.sectionLabel].filter(Boolean).join(" "),
    semesterLabel: meta?.semesterLabel || (meta?.semester ? `Semester ${yearSemesterLabel(meta.semester)}` : ""),
    academicYear: meta?.academicYear ?? "",
    facultyName: meta?.facultyName || ctx.facultyName || "",
    dates: `${dmy(ctx.from)} – ${dmy(ctx.to)}`,
    generatedAt: formatDateTime(new Date()),
    book: ctx.absentOnly ? onlyAbsentees(all) : all,
    ...(sub.broughtForward ? { broughtForward: sub.broughtForward } : {}),
    ...(sub.rebuiltFrom ? { rebuiltFrom: sub.rebuiltFrom } : {}),
    assessment: sub.assessment ?? null,
  };
}

const fileName = (sub: RegisterSubject, ctx: RegisterBookContext) =>
  fileSafe(`Attendance_Register_${sub.subjectCode || sub.subjectName}_${ctx.sectionLabel}_${ctx.from}_to_${ctx.to}`);

export async function downloadSubjectRegisterPdf(sub: RegisterSubject, ctx: RegisterBookContext): Promise<void> {
  const pages = registerBookPages(registerBookInput(sub, ctx));
  const title = `Attendance Register - ${sub.subjectName}`;
  await renderMultiHtmlToPdf(pages.map((p) => registerBookDocument(title, [p])), `${fileName(sub, ctx)}.pdf`, { landscape: true, fitOnePage: true });
}

/** False when a popup blocker stopped the print window. */
export function printSubjectRegister(sub: RegisterSubject, ctx: RegisterBookContext): boolean {
  return printHtml(registerBookDocument(`Attendance Register - ${sub.subjectName}`, registerBookPages(registerBookInput(sub, ctx))));
}
