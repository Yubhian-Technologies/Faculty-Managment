"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Download, Pencil, ScanFace, ClipboardCheck, Share2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/shared/Avatar";
import { AvatarUploadField } from "@/components/shared/AvatarUploadField";
import { getFacultyProfileModules, type ProfileModuleKey } from "@/lib/faculty/profileModules";
import { computeFacultyProfileCompletion } from "@/lib/faculty/profileCompletion";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { migrateFacultyDoc } from "@/lib/faculty/fieldRenames";
import { facultyMobileNo } from "@/lib/faculty/mobileNo";
import { totalYearsOfExperience, formatDuration, allPreviousExperienceEntries } from "@/lib/faculty/experienceCalc";
import { formatDate } from "@/lib/utils";
import { FACT_GRID_COLS_4 } from "@/components/shared/factGrid";
import { toast } from "@/hooks/useToast";
import { DESIGNATION_LABELS, FACULTY_STATUS_LABELS, EMPLOYEE_CATEGORY_LABELS } from "@/types";
import type { FacultyMember, FacultyStatus } from "@/types";
import type { Timestamp } from "firebase/firestore";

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

// The read-only fields grid (Employee ID, Designation, Highest Qualification,
// Experience, Date of Joining, ...) - shared so a faculty member's own "My
// Profile" page (/panel/profile) shows exactly the same fields their HOD
// sees on the faculty detail page, instead of a separately hand-rolled
// (and easily out-of-sync) subset.
export function FacultyIdentityFacts({
  faculty, parentDeptName,
}: {
  faculty: Partial<FacultyMember> & { dateOfJoining?: Timestamp };
  parentDeptName?: string | null;
}) {
  // Lifted so a record still carrying the legacy `qualification` key shows its value.
  const highestQualification = (migrateFacultyDoc(faculty as Record<string, unknown>) as Partial<FacultyMember>).highestQualification;
  const designationLabel = faculty.designation ? (DESIGNATION_LABELS[faculty.designation] ?? faculty.designation) : undefined;
  const employeeCategoryLabel = faculty.employeeCategory ? EMPLOYEE_CATEGORY_LABELS[faculty.employeeCategory] : undefined;

  // Every Previous Experience row PLUS time actually served since Date of
  // Joining, ticking up day by day - see experienceCalc.ts's own doc-comment.
  // `dateOfJoining` is the fallback for a bare login account with no real
  // FacultyMember record (see FacultyProfileHubProps' own doc-comment).
  const joiningDate = faculty.joiningDate ?? faculty.dateOfJoining;
  // Academic + Industry + Research Experience tabs, combined (see
  // experienceCalc.ts's own doc-comment on allPreviousExperienceEntries).
  const previousExperienceEntries = allPreviousExperienceEntries(faculty.academicProfile);
  const hasExperienceData = !!(joiningDate || previousExperienceEntries.length > 0);
  const totalExperience = totalYearsOfExperience(previousExperienceEntries, joiningDate);
  // Internal = time actually served at THIS institution since Date of
  // Joining, ticking up day by day - same live tenure component as above,
  // just without any Previous Experience rows folded in.
  const hasJoiningDate = !!joiningDate;
  const internalExperience = totalYearsOfExperience(undefined, joiningDate);
  // External = every Previous Experience row's own duration (all 3
  // Professional Experience tabs) - fetched automatically from there, never
  // typed in separately; not a live-ticking value like the two above since
  // it only changes when a Previous Experience row is added/edited.
  const hasPreviousExperience = previousExperienceEntries.length > 0;
  const externalExperience = totalYearsOfExperience(previousExperienceEntries, undefined);

  return (
    // Same order the Add/Edit Faculty wizard follows (Identity & Employment
    // -> Role/Employment Details -> Contact Details) so this summary reads
    // as "the same fields, just read-only".
    // Columns follow the width of this block (container query), not the browser window: beside the sidebar, in a tab
    // or at a high zoom the block is much narrower than the window, and four fixed columns ran emails into the
    // next field. Roughly 220px per column: 1 below 320px, 2 up to ~670px, 3 up to ~900px, 4 beyond.
    <div className="@container">
    <div className={`grid gap-4 ${FACT_GRID_COLS_4}`}>
      <Fact label="Employee ID" value={faculty.employeeId} />
      <Fact label="Full Name (as per SSC)" value={facultyDisplayName(faculty) || faculty.legalName} />
      <Fact label="APAAR Faculty ID" value={faculty.apaarFacultyId} />
      <Fact
        label="Department"
        value={
          <span className="flex flex-wrap items-center gap-1.5">
            {faculty.department}
            {parentDeptName && <Badge variant="secondary" className="text-xs">Sub-department of {parentDeptName}</Badge>}
          </span>
        }
      />
      <Fact label="College Email" value={faculty.collegeEmail} />
      <Fact label="Designation" value={designationLabel} />
      <Fact label="Highest Qualification" value={highestQualification} />
      <Fact label="Specialization" value={faculty.specialization} />
      <Fact label="Total Years of Experience" value={hasExperienceData ? formatDuration(totalExperience) : undefined} />
      <Fact label="Internal Experience" value={hasJoiningDate ? formatDuration(internalExperience) : undefined} />
      <Fact label="External Experience" value={hasPreviousExperience ? formatDuration(externalExperience) : undefined} />
      <Fact
        label={faculty.status === "INTERVIEW_DONE" ? "Expected to Join" : "Date of Joining"}
        value={
          faculty.joiningDate ? formatDate(faculty.joiningDate)
            : faculty.dateOfJoining ? formatDate(faculty.dateOfJoining)
            : undefined
        }
      />
      <Fact label="AICTE Faculty ID" value={faculty.aicteFacultyId} />
      <Fact label="Personal Email" value={faculty.email} />
      <Fact label="Mobile No" value={facultyMobileNo(faculty as { mobileNo?: string; phone?: string })} />
      {(faculty.additionalPhoneNumbers ?? []).length > 0 && (
        <Fact
          label="Additional Mobile Numbers"
          value={
            <span className="flex flex-col gap-0.5">
              {faculty.additionalPhoneNumbers?.map((p, i) => (
                <span key={i}>{p.number}{p.label ? ` (${p.label})` : ""}</span>
              ))}
            </span>
          }
        />
      )}
      {/* No home in the Add Faculty wizard - shown last since it's not entered at Add time. */}
      <Fact label="Employee Category" value={employeeCategoryLabel} />
    </div>
    </div>
  );
}

// Profile Completion summary for the viewer-facing faculty detail page only
// (FacultyProfileHub below) - never shown on a faculty member's own "My
// Profile" (that uses MyProfileModuleTiles instead, not this component).
// Guarded by the caller on faculty.id && faculty.employeeId: a real
// FacultyMember record, not a bare login account (e.g. an HOD/Principal's own
// users doc viewed via principal/staff/[uid]).
function FacultyProfileCompletionSummary({ faculty }: { faculty: FacultyMember }) {
  const completion = computeFacultyProfileCompletion(faculty);
  return (
    <div className="pt-4 border-t space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm font-medium">Profile Completion</p>
        <Badge variant={completion.overallPercent >= 100 ? "default" : "secondary"}>{completion.overallPercent}%</Badge>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {completion.sections.map((s) => (
          <Badge key={s.key} variant={s.isComplete ? "default" : "outline"} className="text-xs">
            {s.label}: {s.isComplete ? "Filled" : `${s.percent}%`}
          </Badge>
        ))}
      </div>
    </div>
  );
}

// Status badge for a faculty record - shared between the HOD's faculty
// detail view and a faculty member's own "My Profile" page so both show the
// same Active/On Leave/Resigned/... indicator.
export function FacultyStatusBadge({ status }: { status?: FacultyStatus }) {
  if (!status) return null;
  return <Badge variant={STATUS_VARIANTS[status] ?? "secondary"}>{FACULTY_STATUS_LABELS[status] ?? status}</Badge>;
}

interface FacultyProfileHubProps {
  // Also reused (see principal/staff/[uid]/page.tsx and its siblings) to view a
  // bare login account (HOD/Principal/VP/College Office/Academics/...) that has no
  // real FacultyMember record - those store Date of Joining as `dateOfJoining`
  // (FMSUser's own field name) rather than `joiningDate`, hence the extra field.
  faculty: Partial<FacultyMember> & { dateOfJoining?: Timestamp };
  basePath: string; // e.g. "/hod/faculty/abc123" - tiles link to "{basePath}/{moduleKey}"
  hideFinancialModule?: boolean;
  excludeModules?: ProfileModuleKey[];
  // Appended to every tile link (e.g. "?from=..."); callers that don't pass it
  // link exactly as before.
  linkQuery?: string;
  backHref?: string;
  editHref?: string;
  parentDeptName?: string | null; // shown as a badge next to Department when it's a sub-department
  // Shows a "Re-register Face" action button when provided — the HOD's own
  // faculty detail page passes this to let them send a same-department
  // Faculty member back to first-time facial-attendance registration; other
  // callers of this shared component (Principal's staff view, etc.) simply
  // don't pass it, so they render exactly as before.
  onReRegisterFace?: () => void;
  // Shows a "View Attendance" link to the given href when provided —
  // Management's Principal profile view passes this to reach the Principal's
  // attendance history; other callers don't pass it, so they render exactly
  // as before.
  viewAttendanceHref?: string;
  /** View only (the College Office on the Principal's faculty pages): the photo shows, never uploads. */
  readOnly?: boolean;
  /** Shows a "No Dues Certificate" download button when provided (the office-side faculty profile). */
  onDownloadNoDues?: () => void;
}

interface ProfileModuleTilesProps {
  basePath: string;
  hideFinancialModule?: boolean;
  excludeModules?: ProfileModuleKey[];
  linkQuery?: string;
  includeDisplayName?: boolean;
}

// Just the tile grid, no identity header - for self-profile pages (My Profile)
// that already render their own account-details card above it.
export function ProfileModuleTiles({ basePath, hideFinancialModule, excludeModules, linkQuery, includeDisplayName }: ProfileModuleTilesProps) {
  const modules = getFacultyProfileModules({ hideFinancialModule, excludeModules, includeDisplayName });
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {modules.map((m) => (
        <Link key={m.key} href={`${basePath}/${m.key}${m.key === "display-name" ? "/edit" : ""}${linkQuery ?? ""}`}>
          <Card className="cursor-pointer hover:border-primary hover:shadow-md transition-all duration-200">
            <CardContent className="p-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <m.icon className="h-5 w-5 text-primary" />
                </div>
                <p className="font-medium">{m.label}</p>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}

// Landing page for a faculty member's details: identity summary + one tile per
// module (Personal, Academic Qualification, Research, ...) instead of one long
// scrolling form - each tile routes to its own page (FacultyProfileModuleContent).
export function FacultyProfileHub({
  faculty, basePath, hideFinancialModule, excludeModules, linkQuery, backHref, editHref, parentDeptName, onReRegisterFace, viewAttendanceHref, readOnly, onDownloadNoDues,
}: FacultyProfileHubProps) {
  const designationLabel = faculty.designation ? (DESIGNATION_LABELS[faculty.designation] ?? faculty.designation) : undefined;
  const seatLabels = (faculty as { seatLabels?: string[] }).seatLabels ?? [];
  const headerDescription = [designationLabel, faculty.department, ...seatLabels].filter(Boolean).join(" • ") || undefined;
  const [photoUrl, setPhotoUrl] = useState(faculty.profilePhotoUrl);
  const version = useRef<unknown>(faculty.updatedAt);

  function copyPublicProfileLink() {
    if (!faculty.employeeId) return;
    void navigator.clipboard.writeText(`${window.location.origin}/faculty-public/facultyid=${encodeURIComponent(faculty.employeeId)}`);
    toast({ variant: "success", title: "Public profile link copied" });
  }

  // AvatarUploadField only uploads to Storage - this persists the resulting URL
  // onto the faculty record itself (and, server-side, syncs it to their login
  // account if they have one - see PATCH /api/college/faculty/[id]).
  async function handlePhotoUploaded(url: string) {
    setPhotoUrl(url);
    if (!faculty.id) return;
    try {
      const res = await fetch(`/api/college/faculty/${faculty.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profilePhotoUrl: url, expectedUpdatedAt: version.current }),
      });
      const saved = (await res.json().catch(() => ({}))) as { error?: string; updatedAt?: unknown };
      if (!res.ok) throw new Error(saved.error);
      version.current = saved.updatedAt;
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to save the photo", description: err instanceof Error ? err.message || undefined : undefined });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={facultyDisplayName(faculty) || "Faculty Member"}
        description={headerDescription}
        actions={
          <div className="flex gap-2">
            {backHref && (
              <Button variant="outline" asChild>
                <Link href={backHref}><ArrowLeft className="h-4 w-4 mr-2" />Back</Link>
              </Button>
            )}
            {onReRegisterFace && (
              <Button variant="outline" onClick={onReRegisterFace}>
                <ScanFace className="h-4 w-4 mr-2" />Re-register Face
              </Button>
            )}
            {onDownloadNoDues && (
              <Button variant="outline" onClick={onDownloadNoDues}>
                <Download className="h-4 w-4 mr-2" />No Dues Certificate
              </Button>
            )}
            {viewAttendanceHref && (
              <Button variant="outline" asChild>
                <Link href={viewAttendanceHref}><ClipboardCheck className="h-4 w-4 mr-2" />View Attendance</Link>
              </Button>
            )}
            {faculty.employeeId && (
              <Button variant="outline" onClick={copyPublicProfileLink}>
                <Share2 className="h-4 w-4 mr-2" />Copy Public Profile Link
              </Button>
            )}
          </div>
        }
      />

      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex items-center gap-4 flex-wrap">
            {faculty.id && !readOnly ? (
              <AvatarUploadField
                name={facultyDisplayName(faculty) || "?"}
                photoUrl={photoUrl}
                targetId={faculty.id}
                onUploaded={handlePhotoUploaded}
                onDeleted={() => void handlePhotoUploaded("")}
              />
            ) : (
              <Avatar name={facultyDisplayName(faculty) || "?"} photoUrl={photoUrl} size="lg" />
            )}
            <FacultyStatusBadge status={faculty.status} />
          </div>
          <FacultyIdentityFacts faculty={faculty} parentDeptName={parentDeptName} />
          {faculty.id && faculty.employeeId && (
            <FacultyProfileCompletionSummary faculty={faculty as FacultyMember} />
          )}
          {editHref && (
            <div className="flex justify-end pt-4 border-t">
              <Button asChild>
                <Link href={editHref}><Pencil className="h-4 w-4 mr-2" />Edit Details</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <ProfileModuleTiles basePath={basePath} hideFinancialModule={hideFinancialModule} excludeModules={excludeModules} linkQuery={linkQuery} />
    </div>
  );
}

// Self-profile counterpart to ProfileModuleTiles - the account-details card on
// My Profile pages already shows identity.
export function MyProfileModuleTiles({ basePath, includeDisplayName }: { basePath: string; includeDisplayName?: boolean }) {
  return <ProfileModuleTiles basePath={basePath} includeDisplayName={includeDisplayName} />;
}
