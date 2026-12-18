"use client";

import { dmy, formatDateTime } from "@/lib/utils";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { OfficeAttendanceEditor } from "@/components/attendance/OfficeAttendanceEditor";
import { Card, CardContent } from "@/components/ui/card";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import type { Department, Course } from "@/types";

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

interface FacultyOption {
  facultyId: string;
  name: string;
  designation: string;
  department?: string;
  /** From another department, teaching one of the HOD's classes - only those classes' periods are listed. */
  outside?: boolean;
}

/** One of the HOD's classes (Edit Attendance > By Class). */
interface SectionOption { id: string; label: string; department: string; year: number }

type PeriodStatus = "ON_TIME" | "LATE" | "NOT_MARKED" | "PENDING" | "BY_COLLEAGUE";

interface PeriodRow {
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  courseId: string;
  year: number;
  sectionName: string | null;
  subjectName: string;
  status: PeriodStatus;
  /** A class several faculty teach together, marked by this colleague. */
  markedByName?: string | null;
  submittedAtDisplay: string | null;
  /** Marked on the phone with no internet and sent later - the phone's time at Submit (ISO). */
  markedOfflineAt?: string | null;
  /** Late Marking: posted after the posting window closed, with the faculty's reason. */
  lateMark?: { reason: string; at: string; notCheckedIn: boolean } | null;
  adminUpdated?: { byName: string; at: string | null } | null;
  /** By Class: who teaches this period (each row carries its own teacher). */
  facultyId?: string;
  facultyName?: string;
  /** Open elective batch metadata so all sections of one elective batch appear as one card. */
  electiveGroupId?: string | null;
  electiveBatch?: string | null;
}

// Back-to-back periods of one class (same assignment, same teacher, next period number) are one card.
// In By Faculty mode, all sections of the same open-elective batch in the same/consecutive period(s) also merge into one card.
function groupConsecutive(rows: PeriodRow[], mergeElectives = false): PeriodRow[][] {
  const groups: PeriodRow[][] = [];
  for (const p of [...rows].sort((a, b) => a.periodNumber - b.periodNumber)) {
    const isElective = mergeElectives && !!p.electiveGroupId && !!p.electiveBatch;
    const last = groups.find((g) => {
      const prev = g[g.length - 1];
      if (isElective) {
        return (
          prev.electiveGroupId === p.electiveGroupId &&
          prev.electiveBatch === p.electiveBatch &&
          prev.facultyId === p.facultyId &&
          (p.periodNumber === prev.periodNumber || p.periodNumber === prev.periodNumber + 1)
        );
      }
      return prev.assignmentId === p.assignmentId
        && prev.facultyId === p.facultyId
        && p.periodNumber === prev.periodNumber + 1
        && (!prev.endTime || !p.startTime || prev.endTime === p.startTime);
    });
    if (last) last.push(p);
    else groups.push([p]);
  }
  return groups;
}

function statusBadgeClass(status: PeriodStatus): string {
  switch (status) {
    case "ON_TIME":    return "bg-green-100 text-green-800 border-green-200";
    case "LATE":       return "bg-orange-100 text-orange-800 border-orange-200";
    case "NOT_MARKED": return "bg-red-100 text-red-800 border-red-200";
    case "BY_COLLEAGUE": return "bg-sky-100 text-sky-800 border-sky-200";
    case "PENDING":    return "bg-gray-100 text-gray-600 border-gray-200";
  }
}

const STATUS_LABELS: Record<PeriodStatus, string> = {
  ON_TIME: "On Time",
  LATE: "Late",
  NOT_MARKED: "Not Marked",
  PENDING: "Pending",
  BY_COLLEAGUE: "Marked by Colleague",
};

const statusText = (p: PeriodRow) => (p.status === "BY_COLLEAGUE" && p.markedByName ? `Marked by ${p.markedByName}` : STATUS_LABELS[p.status]);

interface FacultyAttendanceCompletionViewProps {
  title: string;
  description: string;
  // HOD's own view - restricts the Department picker to their own
  // department(s) (user.departments/department). The API route enforces the
  // same restriction server-side regardless (getHodDepartmentScope /
  // canHodEditDepartment) - this is the matching client-side narrowing so an
  // HOD never even sees another department as an option.
  hodScoped?: boolean;
}

export function FacultyAttendanceCompletionView({ title, description, hodScoped }: FacultyAttendanceCompletionViewProps) {
  // Settings > Website Display Name > "Attendance and leave": names shown (and exported) as Display Names - display only.
  const { nameFor } = useFacultyDisplayNames();
  const { user } = useAuth();
  const router = useRouter();

  // Defense-in-depth: the nav item is already hidden from College Admin (see
  // navConfig's hideForRealRoles) and the API 403s them regardless, but a
  // direct URL hit should still bounce rather than render a page that then
  // fails every fetch.
  useEffect(() => {
    if (user && user.realRole === "COLLEGE_ADMIN") {
      router.replace("/principal");
    }
  }, [user, router]);

  const [date, setDate] = useState(todayISO());
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");
  const [courses, setCourses] = useState<Course[]>([]);
  const [isLoadingCourses, setIsLoadingCourses] = useState(false);
  const [selectedCourseId, setSelectedCourseId] = useState("");

  const [faculty, setFaculty] = useState<FacultyOption[]>([]);
  const [isLoadingFaculty, setIsLoadingFaculty] = useState(false);
  const [selectedFacultyId, setSelectedFacultyId] = useState("");

  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  // HOD: By Class (one of their sections, whoever taught it - the default) or By Faculty.
  const [mode, setMode] = useState<"class" | "faculty">(hodScoped ? "class" : "faculty");
  const byClass = !!hodScoped && mode === "class";
  const [sections, setSections] = useState<SectionOption[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState("");
  const [isLoadingPeriods, setIsLoadingPeriods] = useState(false);
  const [editingGroup, setEditingGroup] = useState<PeriodRow[] | null>(null);

  async function refetchPeriods() {
    if (!date || (byClass ? !selectedSectionId : !selectedFacultyId)) { setPeriods([]); return; }
    setIsLoadingPeriods(true);
    try {
      const params = byClass ? new URLSearchParams({ date, sectionId: selectedSectionId }) : new URLSearchParams({ date, facultyId: selectedFacultyId });
      const res = await fetch(`/api/college/faculty-attendance-completion?${params.toString()}`);
      const d = await res.json() as { periods?: PeriodRow[]; error?: string };
      setPeriods(d.periods ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load periods" });
    } finally {
      setIsLoadingPeriods(false);
    }
  }

  const myDepartments = useMyDepartments();
  const hodOwnDepartments = hodScoped
    ? myDepartments.filter(Boolean)
    : null;

  useEffect(() => {
    // An HOD's Edit Attendance has no Department / Course filters - it is their own department only.
    if (hodScoped) return;
    fetchDepartments()
      .then((r) => r.json() as Promise<{ departments: Department[] }>)
      .then((d) => {
        const active = (d.departments ?? []).filter((dep) => dep.isActive);
        const scoped = hodOwnDepartments ? active.filter((dep) => hodOwnDepartments.includes(dep.name)) : active;
        setDepartments(scoped.sort((a, b) => a.name.localeCompare(b.name)));
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load departments" }));
    // hodOwnDepartments is derived fresh from `user` every render - depend on
    // the user identity fields it's built from instead, so this doesn't
    // re-fetch on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myDepartments.join(",")]);

  useEffect(() => {
    // Wrapped so setState calls aren't reachable synchronously from the
    // effect body (react-hooks/set-state-in-effect).
    void (async () => {
      setSelectedCourseId("");
      setCourses([]);
      if (!selectedDepartmentId) return;
      setIsLoadingCourses(true);
      try {
        const res = await fetch(`/api/college/courses?departmentId=${selectedDepartmentId}`);
        const d = await res.json() as { courses: Course[] };
        // GET /api/college/courses also returns a feeder department's own
        // course docs (e.g. a shared first-year "Basic Science" course cross-
        // listed into this department - see getRelatedDepartmentIds) - real,
        // distinct data other pages intentionally show, but here it just
        // looks like the same course name twice with no faculty behind the
        // feeder's copy (this department's own teachingAssignments are never
        // filed under the feeder's course id). Keep only this department's
        // own course docs so the picker only ever offers a course that can
        // actually resolve to this department's faculty.
        const ownOnly = (d.courses ?? []).filter((c) => c.isActive && c.departmentId === selectedDepartmentId);
        setCourses(ownOnly.sort((a, b) => a.name.localeCompare(b.name)));
      } catch {
        toast({ variant: "destructive", title: "Unable to load courses" });
      } finally {
        setIsLoadingCourses(false);
      }
    })();
  }, [selectedDepartmentId]);

  const selectedDepartment = departments.find((d) => d.id === selectedDepartmentId) ?? null;

  useEffect(() => {
    void (async () => {
      setSelectedFacultyId("");
      setFaculty([]);
      setPeriods([]);
      if (!date || (!hodScoped && (!selectedDepartment || !selectedCourseId))) return;
      setIsLoadingFaculty(true);
      try {
        // HOD: the API lists their own department's faculty from the date alone.
        const params = hodScoped
          ? new URLSearchParams({ date })
          : new URLSearchParams({ date, department: selectedDepartment!.name, courseId: selectedCourseId });
        const res = await fetch(`/api/college/faculty-attendance-completion?${params.toString()}`);
        const d = await res.json() as { faculty?: FacultyOption[]; sections?: SectionOption[]; error?: string };
        setFaculty(d.faculty ?? []);
        if (hodScoped) setSections(d.sections ?? []);
      } catch {
        toast({ variant: "destructive", title: "Unable to load faculty" });
      } finally {
        setIsLoadingFaculty(false);
      }
    })();
  }, [selectedDepartment, selectedCourseId, date, hodScoped]);

  // Refetch the periods list when the selected faculty/date changes.
  // The async refetch drives the loader; no synchronous setState here.
  useEffect(() => {
    void (async () => {
      await refetchPeriods();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFacultyId, selectedSectionId, mode, date]);

  const selectedFaculty = faculty.find((f) => f.facultyId === selectedFacultyId) ?? null;
  const markedOnTimeCount = periods.filter((p) => p.status === "ON_TIME").length;
  const ownPeriodCount = periods.filter((p) => p.status !== "BY_COLLEAGUE").length;

  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />

      <div className={editingGroup ? "hidden" : "flex flex-wrap items-end gap-3"}>
        <div className="space-y-2">
          <Label htmlFor="completion-date">Date</Label>
          <Input id="completion-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />
        </div>

        {!hodScoped && (
          <div className="space-y-2">
            <Label htmlFor="completion-department">Department</Label>
            <Select value={selectedDepartmentId} onValueChange={setSelectedDepartmentId}>
              <SelectTrigger id="completion-department" className="w-64">
                <SelectValue placeholder="Select Department" />
              </SelectTrigger>
              <SelectContent>
                {departments.map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {!hodScoped && selectedDepartmentId && (
          <div className="space-y-2">
            <Label htmlFor="completion-course">Course</Label>
            <Select value={selectedCourseId} onValueChange={setSelectedCourseId} disabled={isLoadingCourses}>
              <SelectTrigger id="completion-course" className="w-64">
                <SelectValue placeholder={isLoadingCourses ? "Loading courses…" : "Select Course"} />
              </SelectTrigger>
              <SelectContent>
                {courses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {hodScoped && (
          <SegmentedTabs value={mode} onChange={(k) => { setMode(k as "class" | "faculty"); setPeriods([]); }}
            options={[{ key: "class", label: "By Class" }, { key: "faculty", label: "By Faculty" }]} />
        )}

        {byClass && (
          <div className="space-y-2">
            <Label htmlFor="completion-class">Class</Label>
            <Select value={selectedSectionId} onValueChange={setSelectedSectionId} disabled={isLoadingFaculty}>
              <SelectTrigger id="completion-class" className="w-72">
                <SelectValue placeholder={isLoadingFaculty ? "Loading classes…" : "Select Class"} />
              </SelectTrigger>
              <SelectContent>
                {[...new Set(sections.map((x) => x.department))].map((dept) => (
                  <SelectGroup key={dept}>
                    <SelectLabel>{dept}</SelectLabel>
                    {sections.filter((x) => x.department === dept).map((x) => <SelectItem key={x.id} value={x.id}>{x.label}</SelectItem>)}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {!byClass && (hodScoped || selectedCourseId) && (
          <div className="space-y-2">
            <Label htmlFor="completion-faculty">Faculty</Label>
            <Select value={selectedFacultyId} onValueChange={setSelectedFacultyId} disabled={isLoadingFaculty}>
              <SelectTrigger id="completion-faculty" className="w-64">
                <SelectValue placeholder={isLoadingFaculty ? "Loading faculty…" : "Select Faculty"} />
              </SelectTrigger>
              <SelectContent>
                {hodScoped && faculty.some((f) => f.outside) ? (
                  <>
                    <SelectGroup>
                      <SelectLabel>Your Department</SelectLabel>
                      {faculty.filter((f) => !f.outside).map((f) => (
                        <SelectItem key={f.facultyId} value={f.facultyId}>{nameFor("attendanceLeave", { facultyId: f.facultyId }, f.name)}</SelectItem>
                      ))}
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>Teaching Your Classes</SelectLabel>
                      {faculty.filter((f) => f.outside).map((f) => (
                        <SelectItem key={f.facultyId} value={f.facultyId}>{nameFor("attendanceLeave", { facultyId: f.facultyId }, f.name)}{f.department ? ` · ${f.department}` : ""}</SelectItem>
                      ))}
                    </SelectGroup>
                  </>
                ) : faculty.map((f) => (
                  <SelectItem key={f.facultyId} value={f.facultyId}>{nameFor("attendanceLeave", { facultyId: f.facultyId }, f.name)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {editingGroup && (editingGroup[0].facultyId || selectedFaculty) ? (
        <OfficeAttendanceEditor
          facultyId={editingGroup[0].facultyId ?? selectedFaculty!.facultyId}
          date={date}
          subjectName={editingGroup[0].subjectName}
          sectionLabel={(() => {
            const secs = [...new Set(editingGroup.map((p) => p.sectionName).filter(Boolean))];
            const batch = editingGroup[0].electiveBatch ? ` · Batch ${editingGroup[0].electiveBatch}` : "";
            return `Year ${editingGroup[0].year}${secs.length ? ` / ${secs.join(", ")}` : ""}${batch}`;
          })()}
          periods={editingGroup.map((p) => ({ assignmentId: p.assignmentId, periodNumber: p.periodNumber, startTime: p.startTime, endTime: p.endTime }))}
          onDone={() => { setEditingGroup(null); void refetchPeriods(); }}
          onCancel={() => setEditingGroup(null)}
        />
      ) : !hodScoped && !selectedDepartmentId ? (
        <EmptyState title="Select a department to get started" />
      ) : !hodScoped && !selectedCourseId ? (
        <EmptyState title="Select a course to view its faculty." />
      ) : isLoadingFaculty ? (
        <TableSkeleton rows={3} cols={3} />
      ) : byClass && sections.length === 0 ? (
        <EmptyState title="No classes found in your department" />
      ) : byClass && !selectedSectionId ? (
        <EmptyState title="Select a class to view its periods for this date." />
      ) : !byClass && faculty.length === 0 ? (
        <EmptyState title={hodScoped ? "No faculty found in your department" : "No faculty found for this course"} />
      ) : !byClass && !selectedFacultyId ? (
        <EmptyState title="Select a faculty member to view their periods for this date." />
      ) : isLoadingPeriods ? (
        <TableSkeleton rows={5} cols={5} />
      ) : periods.length === 0 ? (
        <EmptyState
          title="No scheduled periods"
          description={byClass
            ? `${sections.find((x) => x.id === selectedSectionId)?.label ?? "This class"} has no published timetable periods on ${dmy(date)}.`
            : `${selectedFaculty ? nameFor("attendanceLeave", { facultyId: selectedFaculty.facultyId }, selectedFaculty.name) : "This faculty member"} has no published timetable periods on ${dmy(date)}.`}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 text-green-600" />
            {markedOnTimeCount} of {ownPeriodCount} periods marked on time{periods.length > ownPeriodCount ? ` · ${periods.length - ownPeriodCount} marked by a colleague` : ""}
          </div>
          {hodScoped ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {groupConsecutive(periods, !byClass).map((group) => {
                const first = group[0];
                const last = group[group.length - 1];
                const distinctPeriods = [...new Set(group.map((p) => p.periodNumber))].sort((a, b) => a - b);
                const distinctSections = [...new Set(group.map((p) => p.sectionName).filter(Boolean))];
                const pending = group.some((p) => p.status === "PENDING");
                const sameStatus = group.every((p) => statusText(p) === statusText(first));
                const badge = (status: PeriodStatus, text: string) => (
                  <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(status)}`}>{text}</span>
                );
                return (
                  <Card key={`${first.facultyId ?? ""}-${first.electiveGroupId ?? first.assignmentId}-${first.electiveBatch ?? ""}-${first.periodNumber}`}>
                    <CardContent className="space-y-2 p-4 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium">{distinctPeriods.length > 1 ? `Periods ${distinctPeriods[0]}-${distinctPeriods[distinctPeriods.length - 1]}` : `Period ${first.periodNumber}`}</p>
                        <span className="whitespace-nowrap text-xs text-muted-foreground">{first.startTime}–{last.endTime}</span>
                      </div>
                      <p>{first.subjectName}</p>
                      {first.facultyName && <p className="text-xs font-medium">{nameFor("attendanceLeave", { facultyId: first.facultyId }, first.facultyName)}</p>}
                      <p className="text-xs text-muted-foreground">
                        Year {first.year}{distinctSections.length ? ` / ${distinctSections.join(", ")}` : ""}{first.electiveBatch ? ` · Batch ${first.electiveBatch}` : ""}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {sameStatus
                          ? badge(first.status, statusText(first))
                          : distinctPeriods.map((pn) => {
                              const p = group.find((x) => x.periodNumber === pn)!;
                              return <span key={pn}>{badge(p.status, `P${pn}: ${statusText(p)}`)}</span>;
                            })}
                      </div>
                      {group.find((p) => p.adminUpdated)?.adminUpdated && (
                        <p className="text-xs text-violet-700">Updated by {group.find((p) => p.adminUpdated)!.adminUpdated!.byName || "Admin"} (Admin)</p>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        disabled={pending}
                        title={pending ? "Available once the period has ended" : undefined}
                        onClick={() => setEditingGroup(group)}
                      >
                        Edit Attendance
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          ) : (
          <div className="rounded-lg border overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">Period</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">Time</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">Subject</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">Year / Section</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">Status</th>
                    <th className="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">Submitted</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {periods.map((p) => (
                    <tr key={p.periodNumber} className="bg-background">
                      <td className="px-4 py-3 whitespace-nowrap">{p.periodNumber}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{p.startTime}–{p.endTime}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{p.subjectName}</td>
                      <td className="px-4 py-3 whitespace-nowrap">Year {p.year}{p.sectionName ? ` / ${p.sectionName}` : ""}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(p.status)}`}>
                          {statusText(p)}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {p.submittedAtDisplay ?? "—"}
                        {p.markedOfflineAt && (
                          <span className="ml-2 inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800"
                            title="Marked on the faculty's phone with no internet and sent when the connection came back. The time is the phone's own clock.">
                            Marked offline {new Date(p.markedOfflineAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}
                          </span>
                        )}
                        {p.lateMark && (
                          <span className="mt-1 block whitespace-normal text-xs">
                            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                              Marked Late on {formatDateTime(new Date(p.lateMark.at))}
                            </span>
                            {p.lateMark.notCheckedIn && (
                              <span className="ml-1 inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
                                Not checked in that day
                              </span>
                            )}
                            <span className="mt-0.5 block text-muted-foreground">Reason: {p.lateMark.reason}</span>
                          </span>
                        )}
                        {p.adminUpdated && (
                          <span className="ml-2 inline-flex items-center rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800">
                            Updated by {p.adminUpdated.byName || "Admin"} (Admin){p.adminUpdated.at ? ` on ${new Date(p.adminUpdated.at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : ""}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          )}
        </div>
      )}
    </div>
  );
}
