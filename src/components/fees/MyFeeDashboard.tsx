"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { FeeDashboard } from "./FeeDashboard";
import { feeGet, type FeeOptions } from "./feeApi";

// Role-wise Fee Dashboard page (read only): Principal / VP = the whole college, HOD = their students, class
// in-charge = the students of their sections (api/college/fees/dashboard/mine works the students out).
type Meta = { kind: "COLLEGE" | "HOD" | "INCHARGE"; sections: string[]; academicYear: string; today: string };

const TEXT: Record<Meta["kind"], string> = {
  COLLEGE: "View the college's fee position for the year, broken down by category, section, and instalment. Read-only.",
  HOD: "View your department's fee position by category and section, including collections, balances and overdue fees. Read-only.",
  INCHARGE: "View your class's fee position by category, including collections, balances and overdue fees. Read-only.",
};

export function MyFeeDashboard({ permissionsHref }: { permissionsHref?: string }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  useEffect(() => {
    feeGet<Meta>("/api/college/fees/dashboard/mine?meta=1", "")
      .then((d) => { setMeta(d); setAcademicYear(d.academicYear); })
      .catch((e: Error) => setError(e.message));
  }, []);
  const options: FeeOptions | null = meta ? { courses: [], batchesByCourse: {}, admissionTypes: [], academicYear: meta.academicYear, today: meta.today } : null;
  const title = meta?.kind === "INCHARGE" ? "Class Fees" : "Fee Dashboard";
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={meta ? `${TEXT[meta.kind]}${meta.kind === "INCHARGE" && meta.sections.length ? ` Sections: ${meta.sections.join(", ")}.` : ""}` : "Fee position of your students."}
        actions={permissionsHref ? <Button variant="outline" asChild><Link href={permissionsHref}>Fee Permissions</Link></Button> : undefined} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!meta && !error && <div className="h-24 animate-pulse rounded-lg bg-muted" />}
      {meta?.kind === "INCHARGE" && meta.sections.length === 0 && (
        <p className="rounded-lg border bg-card py-10 text-center text-sm text-muted-foreground">You are not the class in-charge of any section. This page shows your class&apos;s fees once the HOD makes you a section&apos;s faculty in-charge.</p>
      )}
      {meta && options && academicYear && !(meta.kind === "INCHARGE" && meta.sections.length === 0) && (
        <FeeDashboard mine collegeId="" options={options} academicYear={academicYear} setAcademicYear={setAcademicYear} />
      )}
    </div>
  );
}
