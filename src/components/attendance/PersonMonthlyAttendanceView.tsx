"use client";

import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { useAppliedFilters } from "@/hooks/useAppliedFilters";
import { LoadButton } from "@/components/shared/LoadButton";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CalendarDays, Download, Pencil } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PersonPendingDays } from "@/components/attendance/regularization/PersonPendingDays";
import { toast } from "@/hooks/useToast";
import { exportToCSV, formatDate, toDate } from "@/lib/utils";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { isManualEditWindowOpen, MANUAL_EDIT_WINDOW_CLOSED_MESSAGE } from "@/lib/attendance/attendanceWindow";
import { checkOutOverrideNote } from "@/lib/checkOutBlockers/rules";
import { ATTENDANCE_STATUS_LABELS } from "@/types";
import type { AttendanceRecord, AttendanceStatus } from "@/types";
import { recordYearOptions } from "@/lib/utils/yearOptions";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const YEARS = recordYearOptions();

function statusBadgeClass(status: AttendanceStatus): string {
  switch (status) {
    case "PRESENT":  return "bg-green-100 text-green-800 border-green-200";
    case "ABSENT":   return "bg-red-100 text-red-800 border-red-200";
    case "NOT_CHECKED_IN": case "NOT_CHECKED_OUT": return "bg-amber-100 text-amber-800 border-amber-200";
    case "HALF_DAY": return "bg-yellow-100 text-yellow-800 border-yellow-200";
    case "ON_LEAVE": return "bg-blue-100 text-blue-800 border-blue-200";
    case "ON_DUTY":  return "bg-purple-100 text-purple-800 border-purple-200";
    case "HOLIDAY":  return "bg-gray-100 text-gray-700 border-gray-200";
    case "WEEKEND":  return "bg-gray-100 text-gray-700 border-gray-200";
    default:         return "bg-gray-100 text-gray-700 border-gray-200";
  }
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}


interface PersonMonthlyAttendanceViewProps {
  // The login uid (users/{uid} doc id) of the person whose month this is -
  // NOT a FacultyMember/other profile doc id, which can differ. Callers
  // must resolve to this uid before linking here (e.g. a roster row's own
  // `uid`, already the login uid - see AttendanceReportView).
  facultyId: string;
  backHref: string;
  /** Opened from the Principal's college-wide report: a College Office login reads anyone's month, view only. */
  collegeWide?: boolean;
  /** Opened by a Functional Unit head for a member: Mark saves through the unit's Correct Attendance (person's college). */
  unitCollegeId?: string;
}

// Monthly per-person attendance view with inline edit, for HOD reviewing a
// Faculty member's month or Principal/VP reviewing an HOD's month - the
// same one-tier cascade /api/college/attendance/manual already enforces
// server-side. Mirrors the self-view "Daily Records" list every role's own
// "My Attendance" page already has, plus a "Mark" action per day so a
// missed/incorrect day doesn't require hunting through the single-date
// Attendance Report one day at a time.
export function PersonMonthlyAttendanceView({ facultyId, backHref, collegeWide, unitCollegeId }: PersonMonthlyAttendanceViewProps) {
  const officeView = useCollegeViewOnly() && !!collegeWide;
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  // Month and year edit a draft; the records are fetched when Load is clicked. Everything shown
  // (title, calendar days, edit window, export name) follows the month actually loaded.
  const { applied, dirty, load: applyFilters } = useAppliedFilters({ year, month });
  const { year: loadedYear, month: loadedMonth } = applied;
  const [personName, setPersonName] = useState<string | null>(null);
  const [registered, setRegistered] = useState(true);
  const [records, setRecords] = useState<(AttendanceRecord & { id: string })[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [markDate, setMarkDate] = useState<string | null>(null);
  const [manualCheckIn, setManualCheckIn] = useState("");
  const [manualCheckOut, setManualCheckOut] = useState("");
  const [manualReason, setManualReason] = useState("");
  const [isMarking, setIsMarking] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/college/attendance?year=${loadedYear}&month=${loadedMonth}&facultyId=${facultyId}${collegeWide ? "&scope=college" : ""}`);
      const json = await res.json() as { personName?: string | null; registered?: boolean; records?: (AttendanceRecord & { id: string })[]; error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to load attendance" });
        return;
      }
      setPersonName(json.personName ?? null);
      setRegistered(json.registered ?? true);
      setRecords(json.records ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load attendance" });
    } finally {
      setIsLoading(false);
    }
  }, [loadedYear, loadedMonth, applied, facultyId, collegeWide]);

  useEffect(() => {
    void (async () => { await load(); })();
  }, [load]);

  function openMarkDialog(date: string, existing?: AttendanceRecord & { id: string }) {
    setMarkDate(date);
    setManualCheckIn(existing?.checkIn ?? "");
    setManualCheckOut(existing?.checkOut ?? "");
    setManualReason("");
  }

  async function handleManualMark() {
    if (!markDate) return;
    setIsMarking(true);
    try {
      const res = await fetch(unitCollegeId ? "/api/college/functional-units/attendance/correct" : "/api/college/attendance/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(unitCollegeId ? { collegeId: unitCollegeId, uid: facultyId } : { facultyId }),
          date: markDate,
          checkIn: manualCheckIn || undefined,
          checkOut: manualCheckOut || undefined,
          reason: manualReason,
        }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to mark attendance" });
        return;
      }
      toast({ title: "Attendance updated" });
      setMarkDate(null);
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to mark attendance" });
    } finally {
      setIsMarking(false);
    }
  }

  // Skips (rather than epoch-fallback-collapsing) any record whose date
  // can't be parsed, so unrelated records never collide on the same map key.
  const recordByDate = new Map<string, AttendanceRecord & { id: string }>();
  for (const r of records) {
    const d = toDate(r.date);
    if (d) recordByDate.set(dateKey(d), r);
  }

  // The month's real calendar days, not just days with a record, so "no
  // record yet" days are still reachable to mark - same rationale as the
  // roster report's NOT_MARKED synthesis.
  const daysInMonth = new Date(loadedYear, loadedMonth, 0).getDate();
  const todayKey = dateKey(now);
  const days = Array.from({ length: daysInMonth }, (_, i) => {
    const d = new Date(loadedYear, loadedMonth - 1, i + 1);
    const key = dateKey(d);
    return { date: d, key, record: recordByDate.get(key) };
  }).filter((d) => d.key <= todayKey || d.record); // hide pure future days with nothing to show

  const checkOutNotAfterCheckIn = !!manualCheckIn && !!manualCheckOut && manualCheckOut <= manualCheckIn;
  // Only days in an open correction cycle get "Mark" (see isManualEditWindowOpen); the rest stay readable.
  const hasClosedDays = days.some(({ date }) => !isManualEditWindowOpen(date));

  function handleExport() {
    const rows = days.map(({ date, key, record }) => ({
      date: formatDate(date),
      day: date.toLocaleDateString("en-IN", { weekday: "long" }),
      // The on-screen "Late" badge (see the day list below) is a derived
      // fact, not a stored field - fold it into the exported status text or
      // it silently disappears from CSV.
      status: record
        ? ATTENDANCE_STATUS_LABELS[record.status] +
          (record.leaveTypeLabel ? ` (${record.leaveTypeLabel})` : "") +
          (record.status === "PRESENT" && isLateCheckIn(record.checkIn, record.permittedCheckInTime, record.lateAfter) ? " (Late)" : "")
        : key === todayKey && registered
          ? "Not Checked In Yet"
          : "No record",
      checkIn: record?.checkIn ?? "",
      checkOut: record?.checkOut ?? "",
      reason: [record?.remarks, record?.lateReason ? `Late: ${record.lateReason}` : null, record?.earlyCheckOut ? `Early Out: ${record.earlyCheckOut.reason}` : null, checkOutOverrideNote(record)].filter(Boolean).join(" | "),
    }));
    exportToCSV(rows, `attendance-${personName ?? "person"}-${MONTH_NAMES[loadedMonth - 1]}-${loadedYear}`, [
      { key: "date", header: "Date" },
      { key: "day", header: "Day" },
      { key: "status", header: "Status" },
      { key: "checkIn", header: "Check In" },
      { key: "checkOut", header: "Check Out" },
      { key: "reason", header: "Reason" },
    ]);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={personName ? `${personName}'s Attendance` : "Attendance"}
        description="Review attendance and correct the days whose cycle is still open."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handleExport} disabled={days.length === 0}>
              <Download className="h-4 w-4 mr-2" />Export CSV
            </Button>
            <Button variant="outline" asChild>
              <Link href={backHref}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Month" />
          </SelectTrigger>
          <SelectContent>
            {MONTH_NAMES.map((name, idx) => (
              <SelectItem key={idx + 1} value={String(idx + 1)}>{name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
          <SelectTrigger className="w-28">
            <SelectValue placeholder="Year" />
          </SelectTrigger>
          <SelectContent>
            {YEARS.map((y) => (
              <SelectItem key={y} value={String(y)}>{y}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <LoadButton dirty={dirty} onClick={applyFilters} loading={isLoading} />
      </div>

      {!officeView && !unitCollegeId && <PersonPendingDays uid={facultyId} name={personName ?? ""} onDecided={() => void load()} />}

      {hasClosedDays && !officeView && (
        <p className="text-xs text-muted-foreground">{MANUAL_EDIT_WINDOW_CLOSED_MESSAGE}</p>
      )}

      {isLoading ? (
        <div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              Daily Records — {MONTH_NAMES[loadedMonth - 1]} {loadedYear}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {days.map(({ date, key, record }) => {
                const dayName = date.toLocaleDateString("en-IN", { weekday: "short" });
                return (
                  <div key={key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
                    <div className="w-32 shrink-0">
                      <p className="text-sm font-medium">{formatDate(date)}</p>
                      <p className="text-xs text-muted-foreground">{dayName}</p>
                    </div>

                    <div className="flex-1 flex items-center gap-1.5">
                      {record ? (
                        <>
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(record.status)}`}>
                            {ATTENDANCE_STATUS_LABELS[record.status]}
                          </span>
                          {record.leaveTypeLabel && (
                            <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                              {record.leaveTypeLabel}
                            </span>
                          )}
                          {record.status === "PRESENT" && isLateCheckIn(record.checkIn, record.permittedCheckInTime, record.lateAfter) && (
                            <span className="inline-flex items-center rounded-full border border-red-200 bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                              Late
                            </span>
                          )}
                        </>
                      ) : key === todayKey && registered ? (
                        // Today never gets a synthesized Absent (fillMissingDays
                        // deliberately excludes it - the day isn't over yet), so
                        // it needs its own label instead of reading like a
                        // no-record gap - but only once they can actually check
                        // in (registered). If they haven't registered at all,
                        // today falls through to the same plain "No record" as
                        // every other empty row below.
                        <span className="inline-flex items-center rounded-full border bg-gray-100 text-gray-600 border-gray-200 px-2.5 py-0.5 text-xs font-semibold">
                          Not Checked In Yet
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">No record</span>
                      )}
                    </div>

                    <div className="min-w-0 w-full text-left sm:w-auto sm:max-w-[55%] sm:text-right">
                      {record?.checkIn || record?.checkOut ? (
                        <p className="text-xs text-muted-foreground whitespace-nowrap">
                          {record.checkIn ?? "—"} – {record.checkOut ?? "—"}
                        </p>
                      ) : null}
                      {record?.remarks ? (
                        <p className="text-xs text-muted-foreground italic mt-0.5 break-words [overflow-wrap:anywhere]">{record.remarks}</p>
                      ) : null}
                      {record?.lateReason ? (
                        <p className="text-xs font-medium text-amber-700 mt-0.5">Late: {record.lateReason}</p>
                      ) : null}
                      {checkOutOverrideNote(record) ? (
                        <p className="text-xs font-medium text-amber-700 mt-0.5">{checkOutOverrideNote(record)}</p>
                      ) : null}
                      {record?.earlyCheckOut ? (
                        <p className="text-xs font-medium text-amber-700 mt-0.5">
                          Early Out{record.earlyCheckOut.permissionIds?.length ? " (with permission)" : ""}: {record.earlyCheckOut.reason}
                        </p>
                      ) : null}
                    </div>

                    {isManualEditWindowOpen(date) && !officeView && (
                      <Button variant="outline" size="sm" className="shrink-0" onClick={() => openMarkDialog(key, record)}>
                        <Pencil className="h-3.5 w-3.5 mr-1" /> Mark
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={!!markDate}
        onOpenChange={(open) => { if (!open) setMarkDate(null); }}
        title={`Mark attendance for ${markDate ?? "this day"}?`}
        description="Use this when they cannot check in or out themselves (for example, when away from campus on official work). It is recorded as a manual entry, separate from a face and location check-in."
        confirmLabel="Save"
        loading={isMarking}
        confirmDisabled={!manualReason.trim() || (!manualCheckIn && !manualCheckOut) || checkOutNotAfterCheckIn}
        onConfirm={() => void handleManualMark()}
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="person-manual-checkin">Check In</Label>
              <Input id="person-manual-checkin" type="time" value={manualCheckIn} onChange={(e) => setManualCheckIn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="person-manual-checkout">Check Out</Label>
              <Input id="person-manual-checkout" type="time" value={manualCheckOut} onChange={(e) => setManualCheckOut(e.target.value)} />
            </div>
          </div>
          {checkOutNotAfterCheckIn && (
            <p className="text-xs text-destructive">Check-out must be after check-in.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="person-manual-reason">Reason (required)</Label>
            <Textarea
              id="person-manual-reason"
              value={manualReason}
              onChange={(e) => setManualReason(e.target.value)}
              rows={3}
              placeholder="Why are you marking this manually?"
            />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
