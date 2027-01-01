"use client";

import Link from "next/link";
import { ArrowLeft, ChevronRight, KeyRound, Pencil, ScanFace } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/shared/Avatar";
import { getSupportingStaffProfileModules } from "@/lib/supportingStaff/profileModules";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffEmployeeCategoryLabel } from "@/lib/supportingStaff/employeeCategory";
import { formatDate } from "@/lib/utils";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS, FACULTY_STATUS_LABELS } from "@/types";
import type { SupportingStaffMember, FacultyStatus } from "@/types";
import { FACT_GRID_COLS_4 } from "@/components/shared/factGrid";

const STATUS_VARIANTS: Record<FacultyStatus, "default" | "secondary" | "outline" | "destructive"> = {
  INTERVIEW_DONE: "outline",
  ACTIVE: "default",
  ON_LEAVE: "outline",
  RESIGNED: "secondary",
  RETIRED: "secondary",
  INACTIVE: "secondary",
  RETAINERSHIP: "default",
};

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === undefined || value === null || value === "") return null;
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground break-words">{label}</p>
      <p className="text-sm font-medium break-words">{value}</p>
    </div>
  );
}

interface Props {
  staff: Partial<SupportingStaffMember>;
  basePath: string; // e.g. "/college-office/non-technical-staff/abc123"
  backHref?: string;
  /** Appended to every module link (e.g. "?back=..."), so a page opened from a list keeps its way back. */
  linkQuery?: string;
  editHref?: string;
  /** Adds an edit button on each section card; only where `${basePath}/<section>/edit` exists. */
  editSections?: boolean;
  /** Shows "Re-register Face" (resets the check-in registration: face and phone). */
  onReRegisterFace?: () => void;
  /** Shows "Reset Password" for this person's login. */
  onResetPassword?: () => void;
}

// Landing page for a Supporting Staff member's details - identity summary +
// one tile per module, mirroring FacultyProfileHub (see that file's own
// comment) but for the simpler SupportingStaffProfileFields shape.
export function SupportingStaffProfileHub({ staff, basePath, backHref, editHref, editSections, linkQuery, onReRegisterFace, onResetPassword }: Props) {
  const designationLabel = staff.designation === "OTHER" && staff.otherDesignationTitle
    ? staff.otherDesignationTitle
    : staff.designation
      ? (NON_TECHNICAL_STAFF_DESIGNATION_LABELS[staff.designation] ?? staff.designation)
      : undefined;
  const modules = getSupportingStaffProfileModules();

  return (
    <div className="space-y-6">
      <PageHeader
        title={supportingStaffDisplayName(staff) || "Staff Member"}
        description={designationLabel}
        actions={
          <div className="flex flex-wrap gap-2">
            {backHref && (
              <Button variant="outline" asChild>
                <Link href={backHref}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
              </Button>
            )}
            {onResetPassword && (
              <Button variant="outline" onClick={onResetPassword}>
                <KeyRound className="h-4 w-4 mr-2" />Reset Password
              </Button>
            )}
            {onReRegisterFace && (
              <Button variant="outline" onClick={onReRegisterFace}>
                <ScanFace className="h-4 w-4 mr-2" />Re-register Face
              </Button>
            )}
            {editHref && (
              <Button asChild>
                <Link href={editHref}><Pencil className="h-4 w-4 mr-2" />Edit</Link>
              </Button>
            )}
          </div>
        }
      />

      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center gap-4 flex-wrap">
            <Avatar name={supportingStaffDisplayName(staff) || "?"} photoUrl={staff.profilePhotoUrl} size="lg" />
            {staff.status && <Badge variant={STATUS_VARIANTS[staff.status] ?? "secondary"}>{FACULTY_STATUS_LABELS[staff.status] ?? staff.status}</Badge>}
          </div>
          <div className="@container">
            <div className={`grid gap-4 ${FACT_GRID_COLS_4}`}>
              <Fact label="Employee ID" value={staff.employeeId} />
              <Fact label="APAAR Faculty ID" value={staff.apaarFacultyId} />
              <Fact label="College Email" value={staff.collegeEmail} />
              <Fact label="Personal Email" value={staff.email} />
              <Fact label="Mobile No" value={staff.mobileNo} />
              <Fact label="Department" value={staff.department || "Centrally managed"} />
              <Fact label="Designation" value={designationLabel} />
              <Fact label="Employee Category" value={staffEmployeeCategoryLabel(staff.employeeCategory)} />
              <Fact label="Date of Joining" value={staff.joiningDate ? formatDate(staff.joiningDate) : undefined} />
              <Fact label="Total Years of Experience" value={staff.totalYearsOfExperience} />
              {(staff.additionalPhoneNumbers ?? []).length > 0 && (
                <Fact
                  label="Additional Mobile Numbers"
                  value={
                    <span className="flex flex-col gap-0.5">
                      {staff.additionalPhoneNumbers?.map((p, i) => (
                        <span key={i}>{p.number}{p.label ? ` (${p.label})` : ""}</span>
                      ))}
                    </span>
                  }
                />
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {modules.map((m) => (
          <div key={m.key} className="relative">
            <Link href={`${basePath}/${m.key}${linkQuery ?? ""}`} className="block h-full">
              <Card className="h-full cursor-pointer hover:border-primary hover:shadow-md transition-all duration-200">
                <CardContent className="p-5 flex items-center justify-between">
                  <div className={`flex items-center gap-3 ${editSections ? "pr-10" : ""}`}>
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                      <m.icon className="h-5 w-5 text-primary" />
                    </div>
                    <p className="font-medium">{m.label}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                </CardContent>
              </Card>
            </Link>
            {editSections && (
              <Button variant="ghost" size="icon" className="absolute right-12 top-1/2 -translate-y-1/2" asChild>
                <Link href={`${basePath}/${m.key}/edit${linkQuery ?? ""}`} title={`Edit ${m.label}`} aria-label={`Edit ${m.label}`}>
                  <Pencil className="h-4 w-4" />
                </Link>
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
