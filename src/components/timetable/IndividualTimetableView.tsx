"use client";

import { useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { facultySpans, slotOwnSpan } from "@/lib/timetable/facultySpans";
import { formatTime12h, SHORT_DAY_LABELS, type FacultyTimetablePdfOptions } from "@/lib/timetable/facultyTimetablePdf";
import { resolveLogoUrl } from "@/lib/timetable/logoAsset";
import { resolveSignatureRows } from "@/lib/timetable/signatureAuthority";
import { subjectAbbreviation } from "@/lib/timetable/subjectAbbreviation";
import { isSubjectColor, SUBJECT_COLORS } from "@/lib/timetable/subjectColors";
import {
  buildFacultyClassRows,
  collegeHeading,
  departmentHeading,
  facultyClassLabel,
  facultyTimetableTitle,
} from "@/lib/timetable/timetableHeader";
import type { DayOfWeek, TeachingAssignment, TimetableSlot } from "@/types";
import { afterCollegeLabel, isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";

interface SelectedTile {
  slot: TimetableSlot & { id: string };
  assignment?: TeachingAssignment;
  day: DayOfWeek;
  period: number;
  span: number;
  timeRange: string;
}

/**
 * On-screen tile view of one faculty member's weekly timetable, styled like
 * InstitutionalTimetableTable (normal section timetable view) while keeping
 * the PDF/print downloads using buildFacultyTimetablePdfHtml unchanged.
 */
export function IndividualTimetableView(opts: FacultyTimetablePdfOptions) {
  const {
    facultyName,
    departmentName,
    semesterLabel,
    days,
    periods,
    slots: slotsIn,
    assignmentById,
    periodTimeFor,
    breakAfter,
    college,
    title,
  } = opts;

  const [selected, setSelected] = useState<SelectedTile | null>(null);
  // Permanent = the standing timetable (no leave substitutions, no covering periods); Daily = the week as it runs.
  const [timetableType, setTimetableType] = useState<"permanent" | "daily">("permanent");
  const slots = useMemo(() => {
    if (timetableType === "daily") return slotsIn;
    return slotsIn
      .filter((s) => !String(s.id ?? "").startsWith("substitute_"))
      .map((s) => {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { substituteFacultyId, substituteFacultyName, substituteForName, substituteDate, ...rest } = s as typeof s & Record<string, unknown>;
        return rest as typeof s;
      });
  }, [slotsIn, timetableType]);

  const resolvedDept = useMemo(() => {
    if (departmentName) return departmentName;
    const inGrid = new Set(slots.map((s) => s.assignmentId));
    return Array.from(
      new Set(Array.from(assignmentById.values()).filter((a) => inGrid.has(a.id)).map((a) => a.department).filter(Boolean))
    ).join(", ");
  }, [departmentName, slots, assignmentById]);

  const academicYear = useMemo(() => slots.find((s) => s.academicYear)?.academicYear, [slots]);
  const deptHeading = departmentHeading(resolvedDept);
  const classRows = useMemo(() => buildFacultyClassRows(slots, assignmentById.values()), [slots, assignmentById]);
  const colorBySectionSubject = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of assignmentById.values()) {
      if (a.cellColor && a.sectionId && a.subjectId) {
        map.set(`${a.sectionId}_${a.subjectId}`, a.cellColor);
      }
    }
    return map;
  }, [assignmentById]);
  const signatureRows = useMemo(
    () => resolveSignatureRows(college?.teachingLoadSignatureRows, resolvedDept),
    [college?.teachingLoadSignatureRows, resolvedDept]
  );

  // If every slot in a period column shares one clock time, show it under P1..Pn just like the normal timetable view.
  const columnTimeByPeriod = useMemo(() => {
    const out = new Map<number, string>();
    for (const p of periods) {
      const ranges = new Set<string>();
      for (const s of slots) {
        if (s.periodNumber !== p) continue;
        const t = periodTimeFor(s.courseId, s.year, p);
        if (t) ranges.add(`${formatTime12h(t.startTime)} - ${formatTime12h(t.endTime)}`);
      }
      if (ranges.size === 1) out.set(p, Array.from(ranges)[0]);
    }
    return out;
  }, [periods, slots, periodTimeFor]);

  function renderGridTable(tableClassName: string) {
    return (
      <table className={tableClassName}>
        <colgroup>
          <col style={{ width: "65px" }} />
          {periods.map((p) => (
            <col key={p} style={{ width: "auto" }} />
          ))}
        </colgroup>
        <thead>
          <tr className="bg-muted/40 border-b">
            <th className="border-r p-2 text-center font-bold text-foreground w-[65px] sticky left-0 z-[5] bg-muted/95 backdrop-blur">
              Day
            </th>
            {periods.map((p) => {
              const range = columnTimeByPeriod.get(p);
              return (
                <th key={p} className="border-r last:border-r-0 p-1.5 text-center font-bold text-foreground">
                  <div>{isAfterCollegePeriod(p) ? afterCollegeLabel(p) : `P${p}`}</div>
                  {range && (
                    <div className="text-[9px] font-normal text-muted-foreground truncate mt-0.5" title={range}>
                      {range}
                    </div>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => {
            const { spans, skipped } = facultySpans(
              periods,
              (p) => slots.filter((s) => s.day === day && s.periodNumber === p),
              breakAfter
            );
            return (
              <tr key={day} className="border-b last:border-b-0 hover:bg-muted/10">
                <td className="border-r p-2 text-center font-bold text-foreground sticky left-0 z-[5] backdrop-blur bg-muted/90">
                  {SHORT_DAY_LABELS[day] ?? day}
                </td>
                {periods.map((period, pi) => {
                  if (skipped.has(pi)) return null;
                  const span = spans.get(pi) ?? 1;
                  const cellSlots = slots.filter((s) => s.day === day && s.periodNumber === period);
                  if (cellSlots.length === 0) {
                    return (
                      <td key={period} className="border-r last:border-r-0 p-1.5 text-center text-muted-foreground/30 font-mono">
                        —
                      </td>
                    );
                  }
                  return (
                    <td key={period} colSpan={span} className="border-r last:border-r-0 p-1 align-middle">
                      <div className="flex flex-col items-center justify-center gap-1">
                        {cellSlots.map((slot, idx) => {
                          const assignment = assignmentById.get(slot.assignmentId);
                          const extra = slot as { courseName?: string; sectionName?: string; department?: string; shortCode?: string };
                          const subAcr = subjectAbbreviation(assignment?.subjectName || slot.subjectName, assignment?.shortCode || extra.shortCode);
                          const classCode =
                            facultyClassLabel({
                              courseName: assignment?.courseName || extra.courseName,
                              year: assignment?.year ?? slot.year,
                              sectionName: assignment?.sectionName || extra.sectionName,
                              departmentName: assignment?.department || extra.department || slot.department,
                            }) || "—";
                          const t = periodTimeFor(slot.courseId, slot.year, period);
                          const own = slotOwnSpan(periods, (p) => slots.filter((s) => s.day === day && s.periodNumber === p), pi, span, slot);
                          const lastT = own > 1 ? periodTimeFor(slot.courseId, slot.year, periods[pi + own - 1]) : undefined;
                          const timeRange = t ? `${formatTime12h(t.startTime)} - ${formatTime12h((lastT ?? t).endTime)}` : "";
                          const colRange = columnTimeByPeriod.get(period);
                          const showSlotTime = Boolean(timeRange && (span > 1 || !colRange || colRange !== timeRange));
                          const isSub = Boolean(slot.substituteFacultyName);
                          const color =
                            slot.cellColor ??
                            assignment?.cellColor ??
                            (slot.sectionId && slot.subjectId ? colorBySectionSubject.get(`${slot.sectionId}_${slot.subjectId}`) : undefined);

                          return (
                            <button
                              key={slot.id || idx}
                              type="button"
                              onClick={() => setSelected({ slot, assignment, day, period, span, timeRange })}
                              className={`w-full rounded px-1.5 py-1.5 text-center transition-all cursor-pointer ${
                                isSub
                                  ? "bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-100/80"
                                  : isSubjectColor(color)
                                    ? `${SUBJECT_COLORS[color].cell} border hover:opacity-90`
                                    : "bg-primary/5 hover:bg-primary/10 border border-primary/20 text-foreground"
                              }`}
                              title={[classCode, assignment?.subjectName || slot.subjectName, timeRange, slot.classroom ? `Room ${slot.classroom}` : ""].filter(Boolean).join(" · ")}
                            >
                              {showSlotTime && (
                                <div className="text-[9px] font-medium text-muted-foreground leading-tight">
                                  {timeRange}
                                </div>
                              )}
                              <div className="font-extrabold text-[10px] sm:text-[11px] tracking-wide text-foreground uppercase leading-tight break-words">
                                {classCode}
                              </div>
                              {subAcr && (
                                <div className="font-extrabold text-[10px] sm:text-[11px] tracking-wide text-foreground uppercase leading-tight break-words">
                                  {subAcr}
                                </div>
                              )}
                              {slot.labBatch && (
                                <div className="text-[8.5px] font-semibold text-muted-foreground truncate">
                                  {slot.labBatch}
                                </div>
                              )}
                              {slot.classroom && (
                                <div className="text-[8.5px] font-semibold text-muted-foreground truncate">
                                  Room: {slot.classroom}
                                </div>
                              )}
                              {isSub && (
                                <div className="text-[8.5px] font-semibold text-amber-800 mt-0.5 truncate">
                                  Sub: {slot.substituteFacultyName}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2" role="tablist" aria-label="Timetable type">
        {([["permanent", "Sem Timetable"], ["daily", "Daily Timetable"]] as const).map(([k, label]) => (
          <Button key={k} role="tab" aria-selected={timetableType === k} size="sm" variant={timetableType === k ? "default" : "outline"} onClick={() => setTimetableType(k)} className="h-8 px-3 text-xs">{label}</Button>
        ))}
        <span className="text-xs text-muted-foreground">{timetableType === "permanent" ? "As built for the semester, without leave substitutions." : "The week as it runs, with substitutions."}</span>
      </div>
      <div className="rounded-lg border bg-card shadow-sm overflow-hidden">
        {/* Letterhead (matches InstitutionalTimetableTable) */}
        <div className="border-b bg-muted/20 px-4 py-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolveLogoUrl(college?.logoUrl)}
              alt=""
              className="h-12 w-12 shrink-0 object-contain"
            />
            <div className="min-w-0 flex-1 text-center">
              {college?.name && (
                <h3 className="text-sm sm:text-base font-bold text-foreground break-words">
                  {collegeHeading(college.name, college.city)}
                </h3>
              )}
              {college?.affiliation && (
                <p className="text-xs font-bold text-foreground break-words">{college.affiliation}</p>
              )}
              {deptHeading && (
                <p className="text-xs font-bold text-foreground break-words">{deptHeading}</p>
              )}
              <p className="text-xs font-bold text-foreground">
                {title || facultyTimetableTitle(academicYear, semesterLabel)}
              </p>
            </div>
            <div className="hidden sm:block h-12 w-12 shrink-0" aria-hidden />
          </div>
          <p className="mt-2 text-center text-xs sm:text-sm font-bold text-foreground break-words">
            Faculty: {facultyName}
          </p>
        </div>

        {/* Mobile horizontally scrollable grid + Desktop full-width grid */}
        <div className="md:hidden overflow-x-auto">
          {renderGridTable("w-full min-w-[680px] table-fixed text-xs border-collapse")}
        </div>
        <div className="hidden md:block w-full">
          {renderGridTable("w-full table-fixed text-xs border-collapse")}
        </div>

        {/* Bottom class & subject list */}
        {classRows.length > 0 && (
          <div className="border-t px-4 py-3 bg-card overflow-x-auto">
            <table className="w-full table-fixed text-xs">
              <colgroup>
                <col style={{ width: "8%" }} />
                <col style={{ width: "28%" }} />
                <col style={{ width: "16%" }} />
                <col style={{ width: "48%" }} />
              </colgroup>
              <thead>
                <tr className="text-left font-bold text-foreground">
                  <th className="px-1 py-1 text-center">S.No</th>
                  <th className="px-1 py-1">Class</th>
                  <th className="px-1 py-1">Sub Acronym</th>
                  <th className="px-1 py-1">Subject Name</th>
                </tr>
              </thead>
              <tbody>
                {classRows.map((r, i) => (
                  <tr key={`${r.cls}|${r.acr}|${r.name}-${i}`} className="text-foreground">
                    <td className="px-1 py-0.5 text-center">{i + 1}</td>
                    <td className="px-1 py-0.5 break-words">{r.cls}</td>
                    <td className="px-1 py-0.5 break-words">{r.acr}</td>
                    <td className="px-1 py-0.5 break-words">{r.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Signature rows */}
        {signatureRows.length > 0 && (
          <div className="border-t px-4 py-4 bg-card space-y-6">
            {signatureRows.map((row, i) => (
              <div key={i} className="flex justify-between gap-2 pt-6 text-xs font-bold text-foreground">
                {row.map((label, j) => (
                  <div
                    key={`${label}-${j}`}
                    className={`flex-1 min-w-0 break-words ${
                      j === 0 ? "text-left" : j === row.length - 1 ? "text-right" : "text-center"
                    }`}
                  >
                    {label}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Period Details Dialog */}
      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between gap-2 text-base">
              <span>Period Details</span>
              {selected && (selected.slot.subjectType === "PRACTICAL" || Boolean(selected.slot.labBatch)) && (
                <Badge variant="secondary" className="gap-1 text-xs">
                  <FlaskConical className="h-3.5 w-3.5" /> Practical / Lab
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {selected && `${SHORT_DAY_LABELS[selected.day] ?? selected.day} · Period ${selected.period}${selected.span > 1 ? `–${selected.period + selected.span - 1}` : ""}`}
            </DialogDescription>
          </DialogHeader>

          {selected && (
            <div className="space-y-4 pt-2">
              <div className="p-3 rounded-lg border bg-muted/30 space-y-1">
                <p className="text-xs font-mono text-primary font-bold">
                  {subjectAbbreviation(selected.assignment?.subjectName || selected.slot.subjectName, selected.assignment?.shortCode || (selected.slot as { shortCode?: string }).shortCode) || "Subject"}
                </p>
                <h3 className="font-bold text-base text-foreground leading-tight">
                  {selected.assignment?.subjectName || selected.slot.subjectName}
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded-lg border bg-card col-span-2">
                  <span className="text-muted-foreground block text-[11px]">Class</span>
                  <span className="font-semibold text-foreground text-sm">
                    {facultyClassLabel({
                      courseName: selected.assignment?.courseName || (selected.slot as { courseName?: string }).courseName,
                      year: selected.assignment?.year ?? selected.slot.year,
                      semester: selected.slot.semester ?? selected.assignment?.semester,
                      sectionName: selected.assignment?.sectionName || (selected.slot as { sectionName?: string }).sectionName,
                      departmentName: selected.assignment?.department || selected.slot.department,
                    }) || "—"}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg border bg-card col-span-2">
                  <span className="text-muted-foreground block text-[11px]">Timing</span>
                  <span className="font-semibold text-foreground text-sm">
                    {selected.timeRange || `Period ${selected.period}`}
                  </span>
                </div>

                {selected.slot.classroom && (
                  <div className="p-2.5 rounded-lg border bg-card col-span-2">
                    <span className="text-muted-foreground block text-[11px]">Room</span>
                    <span className="font-semibold text-foreground text-sm">{selected.slot.classroom}</span>
                  </div>
                )}

                {selected.slot.labBatch && (
                  <div className="p-2.5 rounded-lg border bg-card col-span-2">
                    <span className="text-muted-foreground block text-[11px]">Lab Batch</span>
                    <span className="font-semibold text-foreground text-sm">{selected.slot.labBatch}</span>
                  </div>
                )}

                {selected.slot.substituteFacultyName && (
                  <div className="p-2.5 rounded-lg border bg-amber-50 border-amber-200 col-span-2">
                    <span className="text-amber-800 block text-[11px]">Substitute Faculty</span>
                    <span className="font-semibold text-amber-950 text-sm">{selected.slot.substituteFacultyName}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
