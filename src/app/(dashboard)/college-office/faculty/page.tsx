"use client";

import { cachedFetch } from "@/lib/client/cachedFetch";
import { PermanentDeletionCard } from "@/components/deletion/PermanentDeletionCard";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Wallet, Share2, Mail, Upload, CalendarCheck, ArrowRightLeft, Pencil, UserPlus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadButton } from "@/components/shared/LoadButton";
import { Avatar } from "@/components/shared/Avatar";
import { toast } from "@/hooks/useToast";
import { ChangeCollegeEmailDialog } from "@/components/faculty/ChangeCollegeEmailDialog";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { DESIGNATION_LABELS, EMPLOYEE_CATEGORY_LABELS } from "@/types";
import type { FacultyMember, Designation } from "@/types";

import { OfficeOnlyBadge, ResearchMatchChips, SeatBadges } from "@/components/faculty/facultyListCells";
import { ResearchAreaFilter } from "@/components/faculty/ResearchAreaFilter";
import { FilterSelect, STATUS_OPTIONS, matchesStatus } from "@/components/faculty/FacultyListFilters";
import { filterByResearchArea } from "@/lib/faculty/researchAreas";
import { FACULTY_GROUP_LABELS, facultyGroupOf, isOfficeOwnedFaculty, type FacultyGroup } from "@/lib/faculty/facultyGroup";

type FacultyRow = Record<string, unknown> & FacultyMember;
const departmentOf = (f: FacultyRow) => (f.department as string) || "Unassigned";
const ALL = "__all"; // Radix Select rejects "" as a value
const GROUP_OPTIONS = (Object.keys(FACULTY_GROUP_LABELS) as FacultyGroup[]).map((key) => ({ key, label: FACULTY_GROUP_LABELS[key] }));

// A filter that stays a dropdown after a choice, so another can be picked directly.
function Dropdown({ label, allLabel, value, onChange, options }: { label: string; allLabel: string; value: string; onChange: (v: string) => void; options: { key: string; label: string }[] }) {
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? "" : v)}>
      <SelectTrigger className="h-9 w-auto min-w-[12rem] max-w-[20rem] gap-2 rounded-full text-sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-[320px]">
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// College Office's own faculty list - unlike HOD's Faculty Register, this
// exists only to reach the Promotion & Salary editor per person (see
// [id]/promotion-salary/page.tsx). Office has no other reason to browse or
// edit the faculty roster.
export default function CollegeOfficeFacultyPage() {
  const router = useRouter();
  // Settings > Website Display Name > "Faculty lists": the list shows each person's Display Name (display only).
  const { nameFor } = useFacultyDisplayNames();
  const shownName = (row: { id?: unknown; userUid?: unknown } & Parameters<typeof facultyDisplayName>[0]) =>
    nameFor("facultyLists", { facultyId: row.id as string | undefined, uid: row.userUid as string | undefined }, facultyDisplayName(row));
  const [faculty, setFaculty] = useState<FacultyRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [researchFilter, setResearchFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [emailTarget, setEmailTarget] = useState<{ id: string; employeeId: string; name: string } | null>(null);

  useEffect(() => {
    cachedFetch("/api/college/faculty?withSeats=1")
      .then((r) => (r.ok ? (r.json() as Promise<{ faculty: FacultyRow[] }>) : Promise.reject(new Error())))
      .then((d) => setFaculty(d.faculty ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load faculty" }))
      .finally(() => setIsLoading(false));
  }, [refreshKey]);

  function copyPublicProfileLink(row: FacultyRow) {
    if (!row.employeeId) return;
    void navigator.clipboard.writeText(`${window.location.origin}/faculty-public/facultyid=${encodeURIComponent(row.employeeId)}`);
    toast({ variant: "success", title: "Public profile link copied" });
  }

  // Only the departments the list actually holds, under the same names as its headings.
  const departmentOptions = useMemo(
    () => [...new Set(faculty.map(departmentOf))].sort().map((d) => ({ key: d, label: d })),
    [faculty],
  );

  const shownFaculty = useMemo(
    () => filterByResearchArea(faculty.filter((f) => matchesStatus(f, statusFilter)
      && (!groupFilter || facultyGroupOf(f) === groupFilter)
      && (!deptFilter || departmentOf(f) === deptFilter)), researchFilter),
    [faculty, statusFilter, groupFilter, deptFilter, researchFilter],
  );

  const filtersActive = !!(researchFilter || statusFilter || groupFilter || deptFilter);
  const resetFilters = () => { setResearchFilter(""); setStatusFilter(""); setGroupFilter(""); setDeptFilter(""); };

  const columns: Column<FacultyRow>[] = [
    {
      key: "name",
      header: "Faculty Member",
      render: (row) => (
        <div className="flex items-start gap-3 min-w-0">
          <Avatar name={shownName(row)} photoUrl={row.profilePhotoUrl as string | undefined} size="sm" className="mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-medium leading-tight">{shownName(row) || "-"}</p>
            <p className="text-xs text-muted-foreground">ID: {row.employeeId as string}</p>
          </div>
        </div>
      ),
    },
    {
      key: "designation",
      header: "Designation",
      render: (row) => (
        <div className="space-y-0.5">
          <p className="text-sm">{DESIGNATION_LABELS[row.designation as Designation] ?? (row.designation as string)}</p>
          <SeatBadges row={row} />
          {/* No Faculty - College / Admin tag here: the Faculty Group filter covers it. */}
          {(row.officeOnly as { reason?: string } | undefined)?.reason && <OfficeOnlyBadge row={row} />}
          <ResearchMatchChips row={row} />
        </div>
      ),
    },
    {
      key: "department",
      header: "Department",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.department as string}</span>,
    },
    {
      // Why the person is in their Faculty Group: the Employee Category decides it, plus the office's own mark.
      key: "employeeCategory",
      header: "Employee Category",
      hideOnMobile: true,
      render: (row) => (
        <span className="text-sm text-muted-foreground">
          {row.employeeCategory ? EMPLOYEE_CATEGORY_LABELS[row.employeeCategory] : "-"}
          {row.officeMark ? ` (${row.officeMark})` : ""}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" aria-label="Promotion & Salary" title="Promotion & Salary" onClick={(e) => { e.stopPropagation(); router.push(`/college-office/faculty/${row.id}/promotion-salary`); }}>
            <Wallet className="h-3.5 w-3.5" /><span className="ml-1 hidden sm:inline">Promotion & Salary</span>
          </Button>
          <Button
            variant="ghost" size="sm" aria-label="Change College Email" title="Change College Email"
            onClick={(e) => { e.stopPropagation(); setEmailTarget({ id: row.id as string, employeeId: (row.employeeId as string) ?? "", name: facultyDisplayName(row) || (row.employeeId as string) }); }}
          >
            <Mail className="h-3.5 w-3.5" /><span className="ml-1 hidden sm:inline">Change College Email</span>
          </Button>
          {isOfficeOwnedFaculty(row) && (
            <Button variant="ghost" size="sm" aria-label="Edit" title="Edit" onClick={(e) => { e.stopPropagation(); router.push(`/college-office/faculty/${row.id}/edit`); }}>
              <Pencil className="h-3.5 w-3.5" /><span className="ml-1 hidden sm:inline">Edit</span>
            </Button>
          )}
          <Button variant="ghost" size="sm" aria-label="Copy Public Link" title="Copy Public Link" onClick={(e) => { e.stopPropagation(); copyPublicProfileLink(row); }}>
            <Share2 className="h-3.5 w-3.5" /><span className="ml-1 hidden sm:inline">Copy Public Link</span>
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Faculty"
        description="Update promotion history and salary details, and change a faculty member's college email."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <LoadButton dirty={false} loading={isLoading} onClick={() => { setIsLoading(true); setRefreshKey((k) => k + 1); }} />
            <Button asChild>
              <Link href="/college-office/faculty/new"><UserPlus className="mr-2 h-4 w-4" />Add Faculty</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/college-office/faculty/import"><Upload className="mr-2 h-4 w-4" />Import Faculty</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/college-office/faculty-monthly-attendance"><CalendarCheck className="mr-2 h-4 w-4" />Monthly Attendance</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/college-office/faculty/transfer"><ArrowRightLeft className="mr-2 h-4 w-4" />Transfer Faculty</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/college-office/faculty/college-email-import"><Upload className="mr-2 h-4 w-4" />Bulk Update College Emails</Link>
            </Button>
          </div>
        }
      />

      <DataTable
        data={shownFaculty}
        filterComponent={
          <div className="flex flex-wrap items-center gap-2">
            <ResearchAreaFilter faculty={faculty} value={researchFilter} onChange={setResearchFilter} />
            <FilterSelect label="Status" allLabel="Active & Retainership" value={statusFilter} options={STATUS_OPTIONS} onChange={setStatusFilter} />
            <Dropdown label="Department" allLabel="All Departments" value={deptFilter} onChange={setDeptFilter} options={departmentOptions} />
            <Dropdown label="Faculty Group" allLabel="All Groups" value={groupFilter} onChange={setGroupFilter} options={GROUP_OPTIONS} />
            {filtersActive && <Button variant="ghost" size="sm" onClick={resetFilters}>Reset</Button>}
          </div>
        }
        columns={columns}
        isLoading={isLoading}
        keyExtractor={(r) => r.id as string}
        onRowClick={(row) => router.push(`/college-office/faculty/${row.id}/promotion-salary`)}
        searchPlaceholder="Search by name, employee ID, role..."
        searchKeys={["legalName", "nameAsPerPan", "employeeId", "seatLabels"] as (keyof FacultyRow)[]}
        paginate={false}
        groupBy={departmentOf}
        emptyTitle={faculty.length ? "No faculty match these filters" : "No faculty records yet"}
      />

      <ChangeCollegeEmailDialog
        faculty={emailTarget}
        onClose={() => setEmailTarget(null)}
        onChanged={(id, email) => setFaculty((rows) => rows.map((r) => (r.id === id ? ({ ...r, collegeEmail: email } as FacultyRow) : r)))}
      />

      <PermanentDeletionCard
        kind="faculty"
        onChanged={() => setRefreshKey((k) => k + 1)}
      />
    </div>
  );
}
