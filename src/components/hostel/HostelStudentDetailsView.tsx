"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, BedDouble, UserX } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/shared/Avatar";
import { CardSkeleton } from "@/components/shared/SkeletonLoader";
import { EmptyState } from "@/components/shared/EmptyState";
import { FACT_GRID_COLS_3, FACT_GRID_COLS_4 } from "@/components/shared/factGrid";
import { DETAIL_ROSTER_FIELDS, ROSTER_DETAIL_GROUPS, rosterFieldDisplay, type RosterField } from "@/lib/students/rosterFields";
import { api } from "@/lib/theatre/client";
import { dmy, formatDate } from "@/lib/utils";
import type { HostelStudentDetail } from "@/lib/hostel/server";
import type { StudentRecord } from "@/types";

const DETAIL_FIELD_BY_KEY = new Map(DETAIL_ROSTER_FIELDS.map((f) => [f.key, f]));
const HANDICAPPED_TYPE_LABEL: Record<string, string> = { H: "Hearing", V: "Visual", O: "Other" };
const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive"> = {
  REGULAR: "default",
  DETAINED: "destructive",
  GRADUATED: "secondary",
  DISCONTINUED: "destructive",
};
const STATUS_LABEL: Record<string, string> = {
  REGULAR: "Regular",
  DETAINED: "Detained",
  GRADUATED: "Graduated",
  DISCONTINUED: "Discontinued",
};

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

function Fact({ label, value }: { label: string; value: string | undefined }) {
  if (!value) return null;
  const shown = /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? dmy(value.trim()) : value;
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground break-words">{label.replace(/\s*\((YYYY-MM-DD|DD\/MM\/YYYY)\)\s*$/i, "")}</p>
      <p className="text-sm font-medium break-words">{shown}</p>
    </div>
  );
}

function groupFacts(keys: string[], student: Partial<StudentRecord>): { key: string; label: string; value: string }[] {
  return keys
    .map((k) => DETAIL_FIELD_BY_KEY.get(k))
    .filter((f): f is RosterField => !!f)
    .map((f) => {
      const raw = rosterFieldDisplay(f, student);
      const value = f.key === "handicappedType" && raw ? (HANDICAPPED_TYPE_LABEL[raw] ?? raw) : raw;
      return { key: f.key, label: f.label, value };
    })
    .filter((f) => f.value !== "");
}

function FactCard({ title, keys, student }: { title: string; keys: string[]; student: Partial<StudentRecord> }) {
  const rows = groupFacts(keys, student);
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardContent className="p-5">
        <h3 className="text-sm font-semibold text-foreground mb-4">{title}</h3>
        <div className="@container">
          <div className={`grid gap-x-4 gap-y-4 ${FACT_GRID_COLS_3}`}>
            {rows.map((f) => <Fact key={f.key} label={f.label} value={f.value} />)}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export function HostelStudentDetailsView({
  collegeId,
  studentId,
  backHref,
}: {
  collegeId: string;
  studentId: string;
  backHref: string;
}) {
  const q = useQuery({
    queryKey: ["hostel", "student-detail", collegeId, studentId],
    queryFn: () => api<HostelStudentDetail>(`/api/hostel/students/${collegeId}/${studentId}`),
  });

  const backBtn = (
    <Button variant="outline" asChild>
      <Link href={backHref}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
    </Button>
  );

  if (q.isLoading) {
    return (
      <div className="max-w-5xl space-y-6">
        <PageHeader title="Student Details" actions={backBtn} />
        <CardSkeleton />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2"><CardSkeleton /><CardSkeleton /></div>
      </div>
    );
  }

  if (q.error || !q.data?.student) {
    const message = q.error instanceof Error ? q.error.message : "Unable to load student details.";
    return (
      <div className="max-w-5xl space-y-6">
        <PageHeader title="Student Details" actions={backBtn} />
        <Card>
          <EmptyState
            icon={q.error ? <AlertCircle className="h-8 w-8" /> : <UserX className="h-8 w-8" />}
            title={q.error ? "Unable to load this student" : "Student not found"}
            description={message}
            action={backBtn}
          />
        </Card>
      </div>
    );
  }

  const { student, collegeName, allotment, block, room } = q.data;
  const headerDesc = [collegeName, student.course, student.department, student.year ? ordinalYear(student.year) : undefined]
    .filter(Boolean).join(" · ") || undefined;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader title={student.name || "Student Details"} description={headerDesc} actions={backBtn} />

      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center gap-4 flex-wrap">
            <Avatar name={student.name} photoUrl={student.profilePhotoUrl} size="lg" shape="portrait" />
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={STATUS_VARIANT[student.status] ?? "secondary"}>{STATUS_LABEL[student.status] ?? student.status}</Badge>
              {student.hosteller && <Badge variant="outline">Hosteller</Badge>}
              {student.section
                ? <Badge variant="secondary">Section {student.section}</Badge>
                : <Badge variant="outline" className="text-amber-600 border-amber-300">Unassigned</Badge>}
            </div>
          </div>
          <div className="@container">
            <div className={`grid gap-x-4 gap-y-4 ${FACT_GRID_COLS_4}`}>
              <Fact label="College" value={collegeName} />
              <Fact label="Regd. No" value={student.rollNumber} />
              <Fact label="Course" value={student.course} />
              <Fact label="Department" value={student.department} />
              <Fact label="Core Department" value={student.secondaryDepartment} />
              <Fact label="Academic Year" value={student.year ? ordinalYear(student.year) : undefined} />
              <Fact label="Section" value={student.section} />
              <Fact label="Batch" value={student.batch} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <BedDouble className="h-4 w-4" />Hostel Room &amp; History
            </h3>
            {allotment?.status === "ACTIVE" ? (
              <Badge>Allotted</Badge>
            ) : allotment?.status === "VACATED" ? (
              <Badge variant="secondary">Vacated</Badge>
            ) : (
              <Badge variant="outline">Not Allotted</Badge>
            )}
          </div>
          {allotment?.status === "ACTIVE" && (
            <div className="@container">
              <div className={`grid gap-x-4 gap-y-4 ${FACT_GRID_COLS_4}`}>
                <Fact label="Block" value={block ? `${block.name} (${block.gender === "BOYS" ? "Boys" : "Girls"})` : allotment.blockId} />
                <Fact label="Room" value={room?.roomNo ?? allotment.roomId} />
                <Fact label="Floor" value={room ? (room.floor === 0 ? "Ground Floor" : `Floor ${room.floor}`) : undefined} />
                <Fact label="Bed" value={`Bed ${allotment.bedNo}`} />
                <Fact label="Room Type" value={room ? (room.ac ? "AC" : "Non-AC") : undefined} />
                <Fact label="Allotted On" value={formatDate(new Date(allotment.sinceMs))} />
              </div>
            </div>
          )}
          {!allotment && <p className="text-sm text-muted-foreground">This student has not been allotted a hostel bed yet.</p>}
          {allotment && allotment.history.length > 0 && (
            <div className="space-y-2 border-t pt-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Allotment History</p>
              <div className="space-y-1.5">
                {[...allotment.history].reverse().map((ev, i) => (
                  <div key={`${ev.atMs}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-md border px-3 py-2">
                    <span>
                      <span className="font-semibold">{ev.action}</span>
                      {ev.detail ? ` · ${ev.detail}` : ""}
                      <span className="text-muted-foreground"> · by {ev.byName}</span>
                    </span>
                    <span className="text-muted-foreground">{formatDate(new Date(ev.atMs))}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {ROSTER_DETAIL_GROUPS.map((group) => (
          <FactCard key={group.title} title={group.title} keys={group.keys} student={student} />
        ))}
      </div>
    </div>
  );
}
