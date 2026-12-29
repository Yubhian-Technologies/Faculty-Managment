"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRightLeft, Eye } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar } from "@/components/shared/Avatar";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { FACULTY_STATUS_VARIANTS, JoiningLine, type FacultyListRow } from "@/components/faculty/facultyListCells";
import { toast } from "@/hooks/useToast";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { staffEmployeeCategoryLabel } from "@/lib/supportingStaff/employeeCategory";
import { NON_TECHNICAL_STAFF_DESIGNATION_LABELS, FACULTY_STATUS_LABELS, STAFF_CATEGORY_LABELS, STAFF_GROUP_LABELS } from "@/types";
import { staffGroupOf } from "@/lib/supportingStaff/staffGroup";
import type { FacultyStatus, SupportingStaffCategory, SupportingStaffMember } from "@/types";
import { useListUrlSync } from "@/hooks/useListUrlSync";
import { buildListUrl, readListChoice, withListBack } from "@/lib/listReturn";

// Principal / College Admin's READ-ONLY view of the college's Supporting
// Staff, reached from the Faculty section's "Supporting Staff" tab. Staff
// accounts (College Office, HOD, ...) live in the sibling "Staff" tab.
//
// Deliberately no Add / Import / Export / Set Login / Edit / Delete here, and
// no edit route exists under this path: creating and maintaining supporting
// staff stays with their owners (Technical -> the department's HOD,
// Non-Technical -> College Office), and Principal's management of
// staff accounts is the Staff tab. This page only lets the
// Principal look at the records and open a profile.

type StaffRow = Record<string, unknown> & SupportingStaffMember;

const CATEGORY_TABS: { key: "" | SupportingStaffCategory; label: string }[] = [
  { key: "", label: "All" },
  { key: "NON_TECHNICAL", label: STAFF_CATEGORY_LABELS.NON_TECHNICAL },
  { key: "TECHNICAL", label: STAFF_CATEGORY_LABELS.TECHNICAL },
];

function roleLabel(row: StaffRow): string {
  if (row.designation === "OTHER" && row.otherDesignationTitle) return row.otherDesignationTitle;
  return (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[row.designation] ?? row.designation;
}

const LIST_PATH = "/principal/faculty/supporting-staff";
const ALL = "__all__"; // sentinel - Radix Select rejects "" as a value

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-9 w-auto min-w-[150px] max-w-[260px] rounded-full text-sm"><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All {label}s</SelectItem>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function PrincipalSupportingStaffViewContent() {
  const router = useRouter();
  // The category tab this list was showing when a profile was opened from it, or
  // when the page was refreshed - read once, on arrival; the page then mirrors it
  // back into the URL (listUrl below) and carries it to the profile in `?back=`.
  const searchParams = useSearchParams();
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [category, setCategory] = useState<"" | SupportingStaffCategory>(() =>
    readListChoice<"" | SupportingStaffCategory>(searchParams, "category", ["NON_TECHNICAL", "TECHNICAL"], "")
  );
  const listUrl = buildListUrl(LIST_PATH, { category });
  useListUrlSync(listUrl, LIST_PATH);

  useEffect(() => {
    fetch("/api/college/supporting-staff")
      .then((r) => r.json() as Promise<{ staff?: StaffRow[] }>)
      .then((d) => setStaff(d.staff ?? []))
      .catch(() => toast({ variant: "destructive", title: "Unable to load Supporting Staff" }))
      .finally(() => setIsLoading(false));
  }, []);

  const [fGroup, setFGroup] = useState(ALL);
  const [fDept, setFDept] = useState(ALL);
  const [fGender, setFGender] = useState(ALL);
  const [fQual, setFQual] = useState(ALL);
  const [fDesig, setFDesig] = useState(ALL);
  const [fStatus, setFStatus] = useState(ALL);

  // Filter options come from the records in the chosen category tab.
  const inCategory = useMemo(() => (category ? staff.filter((s) => s.staffCategory === category) : staff), [staff, category]);
  const uniq = (vals: (string | undefined | null)[]) => Array.from(new Set(vals.filter((v): v is string => !!v && !!v.trim()))).sort((a, b) => a.localeCompare(b));
  const deptOptions = useMemo(() => uniq(inCategory.map((s) => s.department)), [inCategory]);
  const qualOptions = useMemo(() => uniq(inCategory.map((s) => s.highestQualification)), [inCategory]);
  const desigOptions = useMemo(() => uniq(inCategory.map((s) => roleLabel(s))), [inCategory]);
  const statusOptions = useMemo(() => uniq(inCategory.map((s) => s.status)), [inCategory]);
  const visible = useMemo(
    () =>
      inCategory.filter(
        (s) =>
          (fGroup === ALL || staffGroupOf(s) === fGroup) &&
          (fDept === ALL || s.department === fDept) &&
          (fGender === ALL || s.gender === fGender) &&
          (fQual === ALL || s.highestQualification === fQual) &&
          (fDesig === ALL || roleLabel(s) === fDesig) &&
          (fStatus === ALL || s.status === fStatus)
      ),
    [inCategory, fGroup, fDept, fGender, fQual, fDesig, fStatus]
  );
  const anyFilter = [fGroup, fDept, fGender, fQual, fDesig, fStatus].some((v) => v !== ALL);
  const resetFilters = () => { setFGroup(ALL); setFDept(ALL); setFGender(ALL); setFQual(ALL); setFDesig(ALL); setFStatus(ALL); };
  const countOf = (key: "" | SupportingStaffCategory) => (key ? staff.filter((s) => s.staffCategory === key).length : staff.length);

  const columns: Column<StaffRow>[] = [
    {
      key: "name",
      header: "Staff Member",
      render: (row) => (
        <div className="flex items-start gap-3 min-w-0">
          <Avatar name={supportingStaffDisplayName(row) || "?"} photoUrl={row.profilePhotoUrl} size="sm" className="mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-medium leading-tight">{supportingStaffDisplayName(row)}</p>
            {row.collegeEmail && <p className="text-xs text-muted-foreground">{row.collegeEmail}</p>}
            <p className="text-xs text-muted-foreground">ID: {row.employeeId}</p>
            <JoiningLine row={row as unknown as FacultyListRow} />
          </div>
        </div>
      ),
    },
    {
      key: "designation",
      header: "Role",
      render: (row) => (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{roleLabel(row)}</p>
          {row.employeeCategory && <p className="text-xs text-muted-foreground">{staffEmployeeCategoryLabel(row.employeeCategory)}</p>}
          {row.highestQualification && <p className="text-xs text-muted-foreground">{row.highestQualification}</p>}
        </div>
      ),
    },
    {
      key: "staffGroup",
      header: "Staff Group",
      render: (row) => STAFF_GROUP_LABELS[staffGroupOf(row)],
    },
    {
      key: "staffCategory",
      header: "Category",
      hideOnMobile: true,
      render: (row) => <Badge variant="secondary" className="text-[10px]">{STAFF_CATEGORY_LABELS[row.staffCategory] ?? row.staffCategory}</Badge>,
    },
    {
      key: "department",
      header: "Department",
      hideOnMobile: true,
      render: (row) => <span className="text-sm text-muted-foreground">{row.department || "Centrally managed"}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <Badge variant={FACULTY_STATUS_VARIANTS[row.status as FacultyStatus] ?? "secondary"}>
          {FACULTY_STATUS_LABELS[row.status as FacultyStatus] ?? row.status}
        </Badge>
      ),
    },
    {
      key: "actions",
      header: "",
      render: (row) => (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0"
          title="View profile"
          onClick={(e) => { e.stopPropagation(); router.push(withListBack(`/principal/faculty/supporting-staff/${row.id}`, listUrl, LIST_PATH)); }}
        >
          <Eye className="h-4 w-4" /><span className="sr-only">View</span>
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Faculty"
        description="Supporting staff records (read only)."
        actions={
          <Button variant="outline" onClick={() => router.push("/principal/faculty/supporting-staff/transfer")}>
            <ArrowRightLeft className="h-4 w-4 mr-1.5" />Transfer Staff
          </Button>
        }
      />

      <SegmentedTabs
        value="supporting"
        options={[
          { key: "faculty", label: "Teaching Staff", href: "/principal/faculty" },
          { key: "supporting", label: "Supporting Staff", href: "/principal/faculty/supporting-staff" },
          { key: "staff", label: "Staff", href: "/principal/faculty/staff" },
        ]}
      />

      <div className="flex gap-2 flex-wrap">
        {CATEGORY_TABS.map((tab) => (
          <button
            key={tab.key || "all"}
            onClick={() => setCategory(tab.key)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
              category === tab.key ? "bg-primary text-primary-foreground border-primary" : "bg-background border-border hover:bg-muted"
            }`}
          >
            {tab.label} <span className="opacity-70">({countOf(tab.key)})</span>
          </button>
        ))}
      </div>

      <div className="flex gap-2 flex-wrap items-center">
        <FilterSelect label="Staff Group" value={fGroup} onChange={setFGroup} options={Object.entries(STAFF_GROUP_LABELS).map(([value, label]) => ({ value, label }))} />
        <FilterSelect label="Department" value={fDept} onChange={setFDept} options={deptOptions.map((v) => ({ value: v, label: v }))} />
        <FilterSelect label="Gender" value={fGender} onChange={setFGender} options={["Male", "Female", "Other"].map((v) => ({ value: v, label: v }))} />
        <FilterSelect label="Qualification" value={fQual} onChange={setFQual} options={qualOptions.map((v) => ({ value: v, label: v }))} />
        <FilterSelect label="Designation" value={fDesig} onChange={setFDesig} options={desigOptions.map((v) => ({ value: v, label: v }))} />
        <FilterSelect
          label="Status"
          value={fStatus}
          onChange={setFStatus}
          options={statusOptions.map((v) => ({ value: v, label: FACULTY_STATUS_LABELS[v as FacultyStatus] ?? v }))}
        />
        {anyFilter && <Button variant="ghost" size="sm" onClick={resetFilters}>Reset</Button>}
      </div>

      <DataTable
        paginate
        data={visible}
        columns={columns}
        isLoading={isLoading}
        keyExtractor={(r) => r.id}
        onRowClick={(row) => router.push(withListBack(`/principal/faculty/supporting-staff/${row.id}`, listUrl, LIST_PATH))}
        searchPlaceholder="Search by name, email, employee ID, department..."
        searchKeys={["legalName", "nameAsPerPan", "email", "collegeEmail", "employeeId", "department"] as (keyof StaffRow)[]}
        emptyTitle="No Supporting Staff records"
        emptyDescription="Supporting staff added by College Office or the department HODs will appear here."
      />

    </div>
  );
}

export default function PrincipalSupportingStaffViewPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-muted-foreground animate-pulse">Loading Supporting Staff...</div>}>
      <PrincipalSupportingStaffViewContent />
    </Suspense>
  );
}
