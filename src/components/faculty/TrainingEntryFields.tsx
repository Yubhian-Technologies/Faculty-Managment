"use client";

import { useEffect, useState } from "react";
import { courseYearNumbers } from "@/lib/college/courseYears";
import { Check, ChevronsUpDown, Plus, Trash2 } from "lucide-react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { CertificateUploadField } from "@/components/shared/CertificateUploadField";
import { NumInput, TextInput, DateInput } from "@/components/shared/ProfileFieldPrimitives";
import { migrateTrainingEntries } from "@/lib/faculty/fieldRenames";
import { normalizeResourcePersonsDetails } from "@/lib/faculty/resourcePersons";
import type {
  TrainingEntry, TrainingEntryType, TrainingParticipationRole, TrainingProgramLevel, TrainingProgramMode,
  TrainingBeneficiaryType, TrainingBeneficiaryDepartmentEntry, TrainingBeneficiarySection, TrainingCoConductor,
  CertificationType,
} from "@/types";
import {
  TRAINING_ENTRY_TYPE_LABELS, TRAINING_PARTICIPATION_ROLE_LABELS,
  TRAINING_PROGRAM_LEVEL_LABELS, TRAINING_PROGRAM_MODE_LABELS, TRAINING_BENEFICIARY_TYPE_LABELS,
  CERTIFICATION_TYPE_LABELS,
} from "@/types";

// Inclusive day count between two "YYYY-MM-DD" dates (both days count, so a
// program running Mon-Fri is 5 days, not 4) - undefined until both ends are
// set and parse cleanly, rather than a stale/zero value.
export function calcDurationDays(from: string | undefined, to: string | undefined): number | undefined {
  if (!from || !to) return undefined;
  const f = new Date(from).getTime();
  const t = new Date(to).getTime();
  if (Number.isNaN(f) || Number.isNaN(t) || t < f) return undefined;
  return Math.round((t - f) / 86400000) + 1;
}

// Participated (just attending) and NPTEL/MOOCs (a self-paced course, no one
// to organize it for) never have a beneficiary audience or resource persons -
// only someone who ran the program does. Exported so the read-only view
// (ProfileFieldsView.tsx's MentorshipModule) hides the same fields the form
// does for the same entry, instead of re-deciding the rule itself.
export function trainingEntryHidesBeneficiaries(item: Pick<TrainingEntry, "participatedOrConducted" | "type">): boolean {
  return item.participatedOrConducted === "PARTICIPATED" || item.participatedOrConducted === "RESOURCE_PERSON" || item.type === "MOOC";
}

// MOOC/Certification report their duration in weeks; every other type reports
// an actual From/To date range (and the day count between them). Exported for
// the same reason as trainingEntryHidesBeneficiaries above.
export function trainingEntryUsesWeeks(item: Pick<TrainingEntry, "type">): boolean {
  return item.type === "MOOC" || item.type === "CERTIFICATION";
}

// Re-exported for ProfileFieldsView.tsx's existing import path - the real
// definition moved to src/lib/faculty/resourcePersons.ts (a plain lib module,
// not "use client") so server code (exportFacultyCsv.ts's buildRow, used by
// the Faculty Profile Completion API route) can import it too.
export { normalizeResourcePersonsDetails };


interface CourseOption { id: string; name: string; departmentId: string; department: string; durationYears: number; }
interface FacultyOption { id: string; name: string; department: string; employeeId: string; }
interface SectionOption { id: string; name: string; year: number; }

const ALL_DEPARTMENTS = "__all__";

// One request for the college's faculty list, shared by every entry on the page and kept for a few minutes (the
// list only changes when someone is added or leaves). A failed request is not kept, so the next open tries again.
const FACULTY_LIST_TTL_MS = 5 * 60 * 1000;
let facultyListCache: { at: number; list: Promise<FacultyOption[]> } | null = null;
function loadCollegeFaculty(): Promise<FacultyOption[]> {
  if (!facultyListCache || Date.now() - facultyListCache.at > FACULTY_LIST_TTL_MS) {
    const entry = {
      at: Date.now(),
      list: fetch("/api/college/faculty/lookup?scope=college")
        .then((r) => (r.ok ? (r.json() as Promise<{ faculty?: FacultyOption[] }>) : Promise.reject(new Error("lookup failed"))))
        .then((d) => d.faculty ?? [])
        .catch(() => { if (facultyListCache === entry) facultyListCache = null; return [] as FacultyOption[]; }),
    };
    facultyListCache = entry;
  }
  return facultyListCache.list;
}

function useCourseOptions(): CourseOption[] {
  const [courses, setCourses] = useState<CourseOption[]>([]);
  useEffect(() => {
    fetch("/api/college/courses/lookup")
      .then((r) => r.json() as Promise<{ courses?: CourseOption[] }>)
      .then((d) => setCourses(d.courses ?? []))
      .catch(() => {});
  }, []);
  return courses;
}

// Sum of every section's count across every Course/Year entry - the
// Beneficiaries "Total Count" for Students is always this, never typed in
// directly (see the caller).
function sumBeneficiarySections(entries: TrainingBeneficiaryDepartmentEntry[]): number {
  return entries.reduce((sum, e) => sum + e.sections.reduce((s, sec) => s + (sec.count || 0), 0), 0);
}

function BeneficiaryDepartmentCard({
  entry, onChange, onRemove,
}: {
  entry: TrainingBeneficiaryDepartmentEntry;
  onChange: (next: TrainingBeneficiaryDepartmentEntry) => void;
  onRemove: () => void;
}) {
  return (
    <div className="rounded-md border bg-background p-2 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium">{entry.courseName} · {entry.department} · Year {entry.year}</p>
        <Button type="button" variant="ghost" size="sm" aria-label="Remove entry" onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5 text-destructive" />
        </Button>
      </div>
      {entry.sections.length === 0 ? (
        <p className="text-xs text-muted-foreground">No sections found for this course and year.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {entry.sections.map((s, i) => (
            <NumInput
              key={s.sectionId}
              label={`Section ${s.sectionName}`}
              value={s.count || undefined}
              onChange={(v) => {
                const nextSections = [...entry.sections];
                nextSections[i] = { ...nextSections[i], count: v };
                onChange({ ...entry, sections: nextSections });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Course + Year are picked first, then that course/year's sections load
// right here with a count input each - filled in as part of the same "add"
// step, not after (the old flow committed an empty-counts card immediately
// on Course/Year selection, pushing section counts into a separate follow-up
// edit). Only "Add Course / Year" commits the whole thing - course, year,
// and every section's count - to the list at once; the form then resets so
// another course/year can be added the same way.
function AddBeneficiaryDepartment({
  courses, existingCourseYears, onAdd,
}: {
  courses: CourseOption[];
  existingCourseYears: Set<string>;
  onAdd: (entry: TrainingBeneficiaryDepartmentEntry) => void;
}) {
  const [courseId, setCourseId] = useState("");
  const [year, setYear] = useState<number | undefined>(undefined);
  const [sections, setSections] = useState<TrainingBeneficiarySection[]>([]);
  const [loading, setLoading] = useState(false);

  const selectedCourse = courses.find((c) => c.id === courseId);
  // The selected course's own years (the Year picker is disabled until a course is chosen).
  const yearOptions = selectedCourse ? courseYearNumbers(selectedCourse.durationYears) : [];
  const isDuplicate = !!selectedCourse && !!year && existingCourseYears.has(`${selectedCourse.id}:${year}`);

  function selectCourse(v: string) {
    setCourseId(v);
    setYear(undefined);
    setSections([]);
  }

  function selectYear(v: string) {
    const y = Number(v);
    setYear(y);
    setSections([]);
    if (!selectedCourse) return;
    setLoading(true);
    fetch(`/api/college/sections/lookup?courseId=${encodeURIComponent(selectedCourse.id)}&year=${y}`)
      .then((r) => r.json() as Promise<{ sections?: SectionOption[] }>)
      .then((data) => setSections((data.sections ?? []).map((s) => ({ sectionId: s.id, sectionName: s.name, count: 0 }))))
      .catch(() => setSections([]))
      .finally(() => setLoading(false));
  }

  function updateSectionCount(sectionId: string, count: number) {
    setSections((prev) => prev.map((s) => (s.sectionId === sectionId ? { ...s, count } : s)));
  }

  function handleAdd() {
    if (!selectedCourse || !year || isDuplicate) return;
    onAdd({
      courseId: selectedCourse.id,
      courseName: selectedCourse.name,
      departmentId: selectedCourse.departmentId,
      department: selectedCourse.department,
      year,
      sections,
    });
    setCourseId("");
    setYear(undefined);
    setSections([]);
  }

  return (
    <div className="space-y-2 rounded-md border border-dashed p-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Course</Label>
          <Select value={courseId} onValueChange={selectCourse}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Select course" /></SelectTrigger>
            <SelectContent>
              {courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.name} ({c.department})</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Year</Label>
          <Select value={year ? String(year) : ""} onValueChange={selectYear} disabled={!courseId}>
            <SelectTrigger className="w-28"><SelectValue placeholder="Year" /></SelectTrigger>
            <SelectContent>
              {yearOptions.map((y) => <SelectItem key={y} value={String(y)}>Year {y}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {loading && <p className="text-xs text-muted-foreground">Loading sections…</p>}
      {!loading && year && sections.length === 0 && (
        <p className="text-xs text-muted-foreground">No sections found for this course and year.</p>
      )}
      {sections.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {sections.map((s) => (
            <NumInput
              key={s.sectionId}
              label={`Section ${s.sectionName}`}
              value={s.count || undefined}
              onChange={(v) => updateSectionCount(s.sectionId, v)}
            />
          ))}
        </div>
      )}
      {isDuplicate && <p className="text-xs text-destructive">This course/year has already been added.</p>}

      <Button type="button" variant="outline" size="sm" disabled={!courseId || !year || loading || isDuplicate} onClick={handleAdd}>
        <Plus className="h-3.5 w-3.5 mr-1" />Add Course / Year
      </Button>
    </div>
  );
}

function CoConductorFields({
  item, update, ownerFacultyId, ownerFacultyName, readOnly,
}: {
  item: TrainingEntry;
  update: (patch: Partial<TrainingEntry>) => void;
  ownerFacultyId?: string;
  ownerFacultyName?: string;
  // True on a co-conductor's own synced copy - only the coordinator (the
  // master copy, i.e. !readOnly) can add/remove co-conducting faculty; everyone else
  // gets a view-only list, per the sync design (syncTrainingEntryCoConductors).
  readOnly: boolean;
}) {
  const coConductingFaculty = item.coConductingFaculty ?? [];
  // The whole college's available faculty (shared, cached request), searched in the browser by name, Employee ID or
  // department. Only fetched where someone can actually add co-conductors: a Conducted program the person owns.
  const [allFaculty, setAllFaculty] = useState<FacultyOption[] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [departmentFilter, setDepartmentFilter] = useState(ALL_DEPARTMENTS);
  const [facultyId, setFacultyId] = useState("");

  useEffect(() => {
    if (readOnly) return;
    let live = true;
    void loadCollegeFaculty().then((list) => { if (live) setAllFaculty(list); });
    return () => { live = false; };
  }, [readOnly]);

  function openPicker() {
    setPickerOpen((o) => !o);
  }

  const alreadyAddedIds = new Set(coConductingFaculty.map((c) => c.facultyId));
  const notAddedYet = (allFaculty ?? []).filter((f) => !alreadyAddedIds.has(f.id) && f.id !== ownerFacultyId);
  const departmentNames = [...new Set(notAddedYet.map((f) => f.department).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  // A department whose last person was just added drops out of the list - fall back to everyone rather than a blank filter.
  const activeFilter = departmentNames.includes(departmentFilter) ? departmentFilter : ALL_DEPARTMENTS;
  const selectableFaculty = activeFilter === ALL_DEPARTMENTS ? notAddedYet : notAddedYet.filter((f) => f.department === activeFilter);
  const picked = notAddedYet.find((f) => f.id === facultyId);

  function addCoConductor() {
    if (!picked) return;
    const next: TrainingCoConductor = { order: coConductingFaculty.length + 2, facultyId: picked.id, name: picked.name, department: picked.department };
    update({ coConductingFaculty: [...coConductingFaculty, next], id: item.id ?? crypto.randomUUID() });
    setFacultyId("");
    setPickerOpen(false);
  }

  function removeCoConductor(facultyId: string) {
    const next = coConductingFaculty
      .filter((c) => c.facultyId !== facultyId)
      .map((c, i) => ({ ...c, order: i + 2 }));
    update({ coConductingFaculty: next });
  }

  // The coordinator is whoever created this entry - item.ownerFacultyName on a
  // synced copy (set by syncTrainingEntryCoConductors), or the current page's
  // own owner when this IS the master entry. Never the page-viewer's own name
  // on a copy - that person is a co-conductor here, not the coordinator.
  const coordinatorName = item.isCoConductedCopy ? (item.ownerFacultyName || "Another faculty member") : (ownerFacultyName || "You");
  const viewerIsCoordinator = !item.isCoConductedCopy;

  return (
    <div className="sm:col-span-2 space-y-2 rounded-lg border p-3">
      <Label>Name of the Faculty / Coordinator</Label>
      <p className="text-sm">
        1. {coordinatorName} {viewerIsCoordinator && <span className="text-xs text-muted-foreground">(You)</span>}
      </p>
      <Label>Co-Conducting Faculty</Label>
      <div className="space-y-1">
        {coConductingFaculty.length === 0 && <p className="text-xs text-muted-foreground">None added yet.</p>}
        {coConductingFaculty.map((c) => (
          <div key={c.facultyId} className="flex items-center justify-between text-sm">
            <span>
              {c.order}. {c.name} <span className="text-xs text-muted-foreground">({c.department})</span>
              {c.facultyId === ownerFacultyId && <span className="text-xs text-muted-foreground"> (You)</span>}
            </span>
            {!readOnly && (
              <Button type="button" variant="ghost" size="sm" onClick={() => removeCoConductor(c.facultyId)}>
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            )}
          </div>
        ))}
      </div>
      {!readOnly && (
        <div className="space-y-2 pt-1">
          <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
            You are the main coordinator. Faculty you add here are kept as co-conducting faculty, and after you save, this program is added
            to their profiles automatically. They do not need to enter it themselves, and they cannot edit it. Only you can change it.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Department</Label>
              <Select value={activeFilter} onValueChange={setDepartmentFilter}>
                <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_DEPARTMENTS}>All Departments</SelectItem>
                  {departmentNames.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Faculty</Label>
              <Button type="button" variant="outline" onClick={openPicker} className="w-72 max-w-full justify-between font-normal">
                <span className={`truncate ${picked ? "" : "text-muted-foreground"}`}>
                  {picked ? `${picked.name}${picked.employeeId ? ` (${picked.employeeId})` : ""}` : "Search by name, Employee ID or department"}
                </span>
                <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={!picked} onClick={addCoConductor}>
              <Plus className="h-3.5 w-3.5 mr-1" />Add Co-Conducting Faculty
            </Button>
          </div>
          {/* Inline, in the page flow: it grows with the form instead of floating over it. */}
          {pickerOpen && (
            <Command className="h-auto rounded-md border">
              <CommandInput placeholder="Type a name, Employee ID or department…" autoFocus />
              <CommandList className="max-h-72">
                <CommandEmpty>{allFaculty === null ? "Loading faculty…" : "No faculty found."}</CommandEmpty>
                {selectableFaculty.map((f) => (
                  <CommandItem
                    key={f.id}
                    value={`${f.name} ${f.employeeId} ${f.department}`}
                    onSelect={() => { setFacultyId(f.id); setPickerOpen(false); }}
                    className="py-2"
                  >
                    <Check className={`mr-2 h-4 w-4 shrink-0 ${f.id === facultyId ? "opacity-100" : "opacity-0"}`} />
                    <span className="flex-1 break-words">
                      {f.name}
                      <span className="ml-2 text-xs text-muted-foreground">{f.department}</span>
                    </span>
                    <span className="ml-3 shrink-0 text-xs text-muted-foreground">{f.employeeId}</span>
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          )}
        </div>
      )}
    </div>
  );
}

interface TrainingEntryFieldsProps {
  item: TrainingEntry;
  update: (patch: Partial<TrainingEntry>) => void;
  // The profile this Mentorship module belongs to - undefined during the
  // Add-Faculty wizard, where the record (and its own facultyId) doesn't
  // exist yet, so co-conductor sync can't apply until the entry is next
  // edited via the module edit page (see syncTrainingEntryCoConductors).
  ownerFacultyId?: string;
  ownerFacultyName?: string;
  // Event Request form only: the certificate is added when the event is closed, not when it is requested.
  hideCertificate?: boolean;
  // New Event Request form only: earliest allowed From/To date (YYYY-MM-DD).
  // Profile forms only: offers Resource Person as a role.
  allowResourcePerson?: boolean;
  minFromDate?: string;
}

export function TrainingEntryFields({ item: rawItem, update, ownerFacultyId, ownerFacultyName, hideCertificate, minFromDate, allowResourcePerson }: TrainingEntryFieldsProps) {
  // An entry loaded from an un-migrated Firestore doc still has the legacy key
  // names - lift it so the form shows that data (callers hand in already-lifted
  // lists, so that the merged patch never mixes old and new keys).
  const item = (migrateTrainingEntries([rawItem]) as TrainingEntry[])[0];
  const courses = useCourseOptions();
  const readOnly = !!item.isCoConductedCopy;
  const beneficiaryDepartments = item.beneficiaryDepartments ?? [];
  const existingCourseYears = new Set(beneficiaryDepartments.map((d) => `${d.courseId}:${d.year}`));

  const hideBeneficiariesAndResourcePersons = trainingEntryHidesBeneficiaries(item);

  // Placement Training and Alumni Talks are always Conducted - there's no
  // "Participated" role for either (see the Type Select below) - and only
  // ever serve Students (placement prep / a talk given TO students, never
  // an audience of fellow faculty).
  const isConductedOnlyStudentsOnly = item.type === "PLACEMENT_TRAINING" || item.type === "ALUMNI_TALK";
  const allowedBeneficiaryTypes: TrainingBeneficiaryType[] = isConductedOnlyStudentsOnly
    ? ["STUDENTS"]
    : ["STUDENTS", "FACULTY"];

  // Keeps beneficiaries inside whatever this type currently allows -
  // switching into/out of Placement Training or Alumni Talks can make a
  // previously valid Faculty pick suddenly disallowed.
  useEffect(() => {
    if (item.beneficiaries && !allowedBeneficiaryTypes.includes(item.beneficiaries)) {
      update({ beneficiaries: allowedBeneficiaryTypes[0] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConductedOnlyStudentsOnly, item.beneficiaries]);

  // The coordinator name only ever got set at the moment "Conducted" was first
  // picked (see the Select below) - if ownerFacultyName wasn't available yet at
  // that instant (e.g. mid Add-Faculty wizard, before the record has a name
  // locked in), it saved blank and nothing ever corrected it afterwards,
  // even though the "1. {coordinator}" line above the co-conducting faculty list
  // looked right here the whole time (it renders live from ownerFacultyName, not
  // from the stored field). This keeps the stored value truthfully in sync
  // whenever a real name becomes available, self-healing on next save.
  useEffect(() => {
    if (!readOnly && item.participatedOrConducted === "CONDUCTED" && ownerFacultyName && item.nameOfTheFacultyCoordinator !== ownerFacultyName) {
      update({ nameOfTheFacultyCoordinator: ownerFacultyName });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, item.participatedOrConducted, item.nameOfTheFacultyCoordinator, ownerFacultyName]);

  return (
    <>
      {readOnly && (
        <div className="sm:col-span-2 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">
          Added automatically — conducted by {item.ownerFacultyName ?? "another faculty member"}. Edit it from their profile.
        </div>
      )}
      <fieldset disabled={readOnly} className="contents">
        <div className="space-y-2">
          <Label>Type</Label>
          <Select
            value={item.type}
            onValueChange={(v) => update({
              type: v as TrainingEntryType,
              pleaseSpecifyType: v === "OTHER" ? item.pleaseSpecifyType : undefined,
              // MOOC/CERTIFICATION don't have a role at all; Placement
              // Training and Alumni Talks always have exactly one (CONDUCTED,
              // no Participated option) - clear/force role and its dependent
              // fields when switching type.
              participatedOrConducted: (v === "MOOC" || v === "CERTIFICATION") ? undefined
                : (v === "PLACEMENT_TRAINING" || v === "ALUMNI_TALK") ? "CONDUCTED" : item.participatedOrConducted,
              nameOfTheFacultyCoordinator: (v === "MOOC" || v === "CERTIFICATION") ? ""
                : (v === "PLACEMENT_TRAINING" || v === "ALUMNI_TALK") ? (ownerFacultyName ?? "") : item.nameOfTheFacultyCoordinator,
              coConductingFaculty: (v === "MOOC" || v === "CERTIFICATION") ? undefined : item.coConductingFaculty,
              remark: (v === "MOOC" || v === "CERTIFICATION" || v === "PLACEMENT_TRAINING" || v === "ALUMNI_TALK") ? undefined : item.remark,
              certificationType: v === "CERTIFICATION" ? item.certificationType : undefined,
            })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(TRAINING_ENTRY_TYPE_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {item.type === "OTHER" && (
          <TextInput label="Specify type" value={item.pleaseSpecifyType} onChange={(v) => update({ pleaseSpecifyType: v })} />
        )}
        {item.type === "CERTIFICATION" ? (
          <div className="space-y-2">
            <Label>Certification Type</Label>
            <Select value={item.certificationType ?? ""} onValueChange={(v) => update({ certificationType: v as CertificationType })}>
              <SelectTrigger onClear={item.certificationType ? () => update({ certificationType: undefined }) : undefined}><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {Object.entries(CERTIFICATION_TYPE_LABELS).map(([k, label]) => (
                  <SelectItem key={k} value={k}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : isConductedOnlyStudentsOnly ? (
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">Participated or Conducted</Label>
            <p className="text-sm font-medium pt-2">Conducted</p>
          </div>
        ) : item.type !== "MOOC" ? (
          <div className="space-y-2">
            <Label>Participated or Conducted</Label>
            <Select
              value={item.participatedOrConducted ?? ""}
              onValueChange={(v) => update({
                participatedOrConducted: v as TrainingParticipationRole,
                nameOfTheFacultyCoordinator: v === "CONDUCTED" ? (ownerFacultyName ?? "") : "",
                coConductingFaculty: v === "CONDUCTED" ? item.coConductingFaculty : undefined,
                remark: v === "PARTICIPATED" ? item.remark : undefined,
              })}
            >
              <SelectTrigger
                onClear={item.participatedOrConducted && item.type !== "PLACEMENT_TRAINING" && item.type !== "ALUMNI_TALK"
                  ? () => update({ participatedOrConducted: undefined, nameOfTheFacultyCoordinator: "", coConductingFaculty: undefined })
                  : undefined}
              ><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {Object.entries(TRAINING_PARTICIPATION_ROLE_LABELS).filter(([k]) => k !== "RESOURCE_PERSON" || (allowResourcePerson && !isConductedOnlyStudentsOnly)).map(([k, label]) => (
                  <SelectItem key={k} value={k}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <TextInput label="Title of the Program" value={item.titleOfTheProgram} onChange={(v) => update({ titleOfTheProgram: v })} />
        {trainingEntryUsesWeeks(item) ? (
          <NumInput label="Number of Weeks" value={item.numberOfWeeks} onChange={(v) => update({ numberOfWeeks: v })} />
        ) : (
          <>
            <DateInput
              label="From Date"
              value={item.fromDate}
              onChange={(v) => update({ fromDate: v, duration: calcDurationDays(v, item.toDate) })}
              min={minFromDate}
            />
            <DateInput
              label="To Date"
              value={item.toDate}
              onChange={(v) => update({ toDate: v, duration: calcDurationDays(item.fromDate, v) })}
              min={item.fromDate && (!minFromDate || item.fromDate >= minFromDate) ? item.fromDate : minFromDate}
            />
            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">Duration</Label>
              <p className="text-sm font-medium pt-2">{item.duration ? `${item.duration} day${item.duration === 1 ? "" : "s"}` : "-"}</p>
            </div>
          </>
        )}
        <div className="space-y-2">
          <Label>National / International</Label>
          <Select value={item.nationalInternational ?? ""} onValueChange={(v) => update({ nationalInternational: v as TrainingProgramLevel })}>
            <SelectTrigger onClear={item.nationalInternational ? () => update({ nationalInternational: undefined }) : undefined}><SelectValue placeholder="Select" /></SelectTrigger>
            <SelectContent>
              {Object.entries(TRAINING_PROGRAM_LEVEL_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <TextInput label={item.participatedOrConducted === "RESOURCE_PERSON" ? "College / Institution and Place" : "Place"} value={item.place} onChange={(v) => update({ place: v })} placeholder="Bhimavaram" />
        <div className="space-y-2">
          <Label>Mode of the Program</Label>
          <Select value={item.modeOfTheProgram ?? ""} onValueChange={(v) => update({ modeOfTheProgram: v as TrainingProgramMode })}>
            <SelectTrigger onClear={item.modeOfTheProgram ? () => update({ modeOfTheProgram: undefined }) : undefined}><SelectValue placeholder="Select mode" /></SelectTrigger>
            <SelectContent>
              {Object.entries(TRAINING_PROGRAM_MODE_LABELS).map(([k, label]) => (
                <SelectItem key={k} value={k}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {!hideBeneficiariesAndResourcePersons && (
        <div className="sm:col-span-2 space-y-2 rounded-lg border p-3">
            <Label>Beneficiaries</Label>
            <Select value={item.beneficiaries ?? ""} onValueChange={(v) => update({ beneficiaries: v as TrainingBeneficiaryType })}>
              <SelectTrigger className="w-44" onClear={item.beneficiaries ? () => update({ beneficiaries: undefined }) : undefined}><SelectValue placeholder="Students / Faculty" /></SelectTrigger>
              <SelectContent>
                {Object.entries(TRAINING_BENEFICIARY_TYPE_LABELS)
                  .filter(([k]) => allowedBeneficiaryTypes.includes(k as TrainingBeneficiaryType))
                  .map(([k, label]) => (
                    <SelectItem key={k} value={k}>{label}</SelectItem>
                  ))}
              </SelectContent>
            </Select>

            {item.beneficiaries === "STUDENTS" && (
              <div className="space-y-2">
                {beneficiaryDepartments.map((d, i) => (
                  <BeneficiaryDepartmentCard
                    key={`${d.courseId}-${d.year}`}
                    entry={d}
                    onChange={(next) => {
                      const nextList = [...beneficiaryDepartments];
                      nextList[i] = next;
                      update({ beneficiaryDepartments: nextList, totalCount: sumBeneficiarySections(nextList) });
                    }}
                    onRemove={() => {
                      const nextList = beneficiaryDepartments.filter((_, idx) => idx !== i);
                      update({ beneficiaryDepartments: nextList, totalCount: sumBeneficiarySections(nextList) });
                    }}
                  />
                ))}
                <AddBeneficiaryDepartment
                  courses={courses}
                  existingCourseYears={existingCourseYears}
                  onAdd={(entry) => {
                    const nextList = [...beneficiaryDepartments, entry];
                    update({ beneficiaryDepartments: nextList, totalCount: sumBeneficiarySections(nextList) });
                  }}
                />
                <div className="space-y-2">
                  <Label>Total Count</Label>
                  {/* Sum of every section's count above - not entered directly. */}
                  <Input value={sumBeneficiarySections(beneficiaryDepartments)} readOnly disabled className="bg-muted max-w-xs" />
                </div>
              </div>
            )}

            {item.beneficiaries === "FACULTY" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <NumInput
                  label="Internal Count"
                  value={item.internalCount}
                  onChange={(v) => update({ internalCount: v, totalCount: v + (item.externalCount ?? 0) })}
                />
                <NumInput
                  label="External Count"
                  value={item.externalCount}
                  onChange={(v) => update({ externalCount: v, totalCount: (item.internalCount ?? 0) + v })}
                />
                <div className="space-y-2">
                  <Label>Total Count</Label>
                  {/* Internal + External - not entered directly. */}
                  <Input value={(item.internalCount ?? 0) + (item.externalCount ?? 0)} readOnly disabled className="bg-muted" />
                </div>
              </div>
            )}
        </div>
        )}

        {item.participatedOrConducted === "CONDUCTED" && (
          <CoConductorFields
            item={item} update={update} ownerFacultyId={ownerFacultyId} ownerFacultyName={ownerFacultyName}
            readOnly={readOnly}
          />
        )}
        {item.participatedOrConducted === "PARTICIPATED" && (
          <div className="sm:col-span-2 space-y-2">
            <Label>Remark</Label>
            <Textarea value={item.remark ?? ""} onChange={(e) => update({ remark: e.target.value })} />
          </div>
        )}

        {!hideBeneficiariesAndResourcePersons && (
          <>
            <NumInput
              label="Number of Resource Persons"
              value={item.numberOfResourcePersons}
              onChange={(v) => update({
                numberOfResourcePersons: v,
                // Keep the details array in lockstep with the count - growing it
                // pads with blanks, shrinking it drops the trailing entries.
                resourcePersonsDetails: Array.from({ length: v }, (_, i) => normalizeResourcePersonsDetails(item.resourcePersonsDetails)[i] ?? ""),
              })}
            />
            {Array.from({ length: item.numberOfResourcePersons ?? 0 }).map((_, i) => (
              <TextInput
                key={i}
                label={`Resource Person ${i + 1} - Details`}
                value={normalizeResourcePersonsDetails(item.resourcePersonsDetails)[i]}
                onChange={(v) => {
                  const next = [...normalizeResourcePersonsDetails(item.resourcePersonsDetails)];
                  next[i] = v;
                  update({ resourcePersonsDetails: next });
                }}
                placeholder="Name / affiliation"
              />
            ))}
          </>
        )}
        <div className="sm:col-span-2 space-y-2">
          <Label>Other Details</Label>
          <Textarea value={item.otherDetails ?? ""} onChange={(e) => update({ otherDetails: e.target.value })} />
        </div>
        <div className="sm:col-span-2 space-y-1.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {!hideCertificate && (
              <CertificateUploadField
                value={item.certificateUrl}
                onUploaded={(url) => update({ certificateUrl: url })}
                onRemoved={() => update({ certificateUrl: "" })}
                label="Certificate"
                buttonText="Upload Certificate"
              />
            )}
            <CertificateUploadField
              value={item.brochureUrl}
              onUploaded={(url) => update({ brochureUrl: url })}
              onRemoved={() => update({ brochureUrl: "" })}
              label="Brochure"
              uploadedText="Brochure uploaded"
              buttonText="Upload Brochure"
            />
          </div>
          <p className="text-xs text-muted-foreground">PNG, JPG or PDF, up to 5 MB.</p>
        </div>
      </fieldset>
    </>
  );
}
