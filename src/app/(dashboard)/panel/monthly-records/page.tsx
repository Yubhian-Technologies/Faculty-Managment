"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { FacultyAttendanceReportView } from "@/components/attendance/FacultyAttendanceReportView";
import { StudentAttendanceReportView } from "@/components/attendance/StudentAttendanceReportView";
import { ClassDayRegister } from "@/components/attendance/ClassDayRegister";
import { SubjectDayWiseNotMarkedPanel } from "@/components/attendance/SubjectDayWiseNotMarkedPanel";

interface FacultySection {
  sectionId: string;
  label: string;
  studentCount: number;
  /** Taught only in semesters that have ended. */
  previous?: boolean;
}

type Tab = "teaching" | "classes" | "class" | "day";

// Faculty Attendance Report. "My subjects": the sections this faculty member
// teaches (from their own teaching assignments -
// /api/college/class-work-records/sections), then one filter + Load page for
// Day / Month / Period / Semester / Till now. "Class attendance": the whole
// section's report (every subject, any faculty) for a section they currently
// teach in; the report route re-checks it. "My class": shown only to a class
// incharge (faculty incharge of at least one section) - the student attendance
// report with its filters, limited to the sections they are in charge of
// (/api/college/sections already returns just those for a faculty login, and the
// report route re-checks it).
export default function FacultyAttendanceReportPage() {
  const [sections, setSections] = useState<FacultySection[] | null>(null);
  const [inchargeCount, setInchargeCount] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("teaching");
  const [includePrevious, setIncludePrevious] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/class-work-records/sections");
        if (!res.ok) throw new Error("Unable to load sections");
        const json = (await res.json()) as { sections?: FacultySection[] };
        setSections(json.sections ?? []);
      } catch {
        toast({ variant: "destructive", title: "Unable to load your sections" });
        setSections([]);
      }
    })();
    void (async () => {
      try {
        const res = await fetch("/api/college/sections?inchargeOnly=1");
        const json = (await res.json()) as { sections?: { id?: string }[] };
        setInchargeCount(res.ok ? (json.sections ?? []).filter((s) => !!s.id).length : 0);
      } catch {
        setInchargeCount(0);
      }
    })();
  }, []);

  if (sections === null || inchargeCount === null) return <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />;

  const isIncharge = inchargeCount > 0;
  const hasTeaching = sections.length > 0;
  const showDay = isIncharge && tab === "day";
  const showClass = isIncharge && !showDay && (tab === "class" || !hasTeaching);

  const shownSections = sections.filter((s) => includePrevious || !s.previous);

  if (!hasTeaching && !isIncharge) {
    return (
      <div className="space-y-6">
        <PageHeader title="Attendance Register" description="Attendance and class work history of your sections." />
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            You have no assigned sections yet. Ask your HOD to assign you to a section and subject first.
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {(hasTeaching || isIncharge) && (
        <SegmentedTabs
          value={showDay ? "day" : showClass ? "class" : tab === "classes" && hasTeaching ? "classes" : "teaching"}
          onChange={(k) => setTab(k as Tab)}
          options={[
            ...(hasTeaching ? [{ key: "teaching", label: "My Subjects" }, { key: "classes", label: "Class Attendance" }] : []),
            ...(isIncharge ? [{ key: "class", label: "My Class (In-charge)" }, { key: "day", label: "Class Day Register" }] : []),
          ]}
        />
      )}
      {hasTeaching && !showDay && !showClass && (
        <div className="flex items-center gap-2">
          <Checkbox id="include-previous" checked={includePrevious} onCheckedChange={(v) => setIncludePrevious(v === true)} />
          <Label htmlFor="include-previous">Include Previous Semesters</Label>
        </div>
      )}
      {showDay ? (
        <ClassDayRegister />
      ) : showClass ? (
        <div className="space-y-4">
          <SubjectDayWiseNotMarkedPanel
            mode="incharge"
            title="Class Teacher — Section Subjects Day-Wise Attendance"
          />
          <StudentAttendanceReportView key="incharge" title="My Class Attendance" scoped onlyOwnYears inchargeOnly />
        </div>
      ) : tab === "classes" && hasTeaching ? (
        <StudentAttendanceReportView key={`classes-${includePrevious}`} title="Class Attendance" teaching includePrevious={includePrevious} />
      ) : (
        <div className="space-y-4">
          <SubjectDayWiseNotMarkedPanel
            mode="faculty"
            title="My Subjects — Day-Wise Attendance Not Marked"
          />
          <FacultyAttendanceReportView key={String(includePrevious)} sections={shownSections} includePrevious={includePrevious} />
        </div>
      )}
    </div>
  );
}
