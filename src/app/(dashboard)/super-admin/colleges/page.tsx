"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Plus, ToggleLeft, ToggleRight, Pencil, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { LoadButton } from "@/components/shared/LoadButton";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PasswordConfirmDialog, passwordProblem, withPassword } from "@/components/shared/PasswordConfirmDialog";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { CollegeCompare } from "@/components/colleges/CollegeCompare";
import { toast } from "@/hooks/useToast";
import { COLLEGE_TYPE_LABELS } from "@/types";
import { COLLEGE_CATEGORY_LABELS } from "@/types";
import type { CollegeCategory, CollegeType } from "@/types";

const COLLEGE_TYPES: CollegeType[] = ["ENGINEERING", "SCHOOL", "DENTAL", "PHARMACY", "POLYTECHNIC", "DEGREE"];

type CollegeRow = {
  id: string;
  name: string;
  type?: CollegeType;
  collegeCategory?: CollegeCategory;
  locationId?: string;
  locationName?: string;
  address: string;
  contactEmail: string;
  contactPhone: string;
  isActive: boolean;
  [key: string]: unknown;
};

export default function CollegesPage() {
  const router = useRouter();
  const [colleges, setColleges] = useState<CollegeRow[]>([]);
  const [locationMap, setLocationMap] = useState<Record<string, string>>({});
  const [typeFilter, setTypeFilter] = useState<CollegeType | "All">("All");
  const [categoryFilter, setCategoryFilter] = useState<CollegeCategory | "All">("All");
  const [view, setView] = useState<"list" | "compare">("list");
  const [isLoading, setIsLoading] = useState(true);
  const [toggling, setToggling] = useState<string | null>(null);
  const [confirmCollege, setConfirmCollege] = useState<CollegeRow | null>(null);
  const [deleteCollege, setDeleteCollege] = useState<CollegeRow | null>(null);

  async function load() {
    setIsLoading(true);
    try {
      const [collegesRes, locationsRes] = await Promise.all([
        fetch("/api/admin/colleges"),
        fetch("/api/admin/locations"),
      ]);
      const collegesData = await collegesRes.json() as { colleges: CollegeRow[] };
      const locationsData = await locationsRes.json() as { locations: { id: string; name: string }[] };

      const map: Record<string, string> = {};
      for (const l of locationsData.locations ?? []) map[l.id] = l.name;
      setLocationMap(map);
      setColleges(collegesData.colleges ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load colleges" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function toggleActive(college: CollegeRow) {
    setToggling(college.id);
    try {
      const res = await fetch("/api/admin/colleges", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ collegeId: college.id, isActive: !college.isActive }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: `College ${college.isActive ? "deactivated" : "activated"}` });
      await load();
    } catch {
      toast({ variant: "destructive", title: "Unable to update college" });
    } finally {
      setToggling(null);
      setConfirmCollege(null);
    }
  }

  /** Null when done (or refused for another reason, shown as a toast); a wrong password returns its message. */
  async function handleDelete(college: CollegeRow, password: string): Promise<string | null> {
    try {
      const res = await fetch(`/api/admin/colleges?collegeId=${college.id}`, withPassword("DELETE", password));
      const data = await res.json().catch(() => ({}));
      const problem = passwordProblem(data);
      if (problem) return problem;
      if (!res.ok) throw new Error(data?.error || "Unable to delete college");
      toast({ variant: "success", title: "College deleted" });
      setDeleteCollege(null);
      await load();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Unable to delete college",
        description: err instanceof Error ? err.message : undefined,
      });
    }
    return null;
  }

  const columns: Column<CollegeRow>[] = [
    {
      key: "name",
      header: "College",
      // Full-width Firestore doc ID under the name used to force this column
      // (and the whole table) wider than the viewport - truncated to a fixed
      // width instead, with the full ID still reachable via the title
      // tooltip on hover/long-press.
      className: "max-w-[220px]",
      render: (row) => (
        <div className="min-w-0">
          <p className="font-medium truncate">{row.name}</p>
          <p className="text-xs text-muted-foreground truncate" title={row.id}>{row.id}</p>
        </div>
      ),
    },
    {
      key: "type",
      header: "Type",
      hideOnMobile: true,
      render: (row) => (
        row.type ? (
          <Badge variant="outline" className="text-xs font-normal">{COLLEGE_TYPE_LABELS[row.type]}</Badge>
        ) : (
          <span className="text-xs text-muted-foreground italic">Unspecified</span>
        )
      ),
    },
    {
      key: "collegeCategory",
      header: "Category",
      hideOnMobile: true,
      // A college saved before the category existed has none, and counts as Main.
      render: (row) => (
        <Badge variant={row.collegeCategory === "TEST" ? "in_progress" : "secondary"} className="text-xs font-normal">
          {COLLEGE_CATEGORY_LABELS[row.collegeCategory === "TEST" ? "TEST" : "MAIN"]}
        </Badge>
      ),
      csvValue: (row) => COLLEGE_CATEGORY_LABELS[row.collegeCategory === "TEST" ? "TEST" : "MAIN"],
    },
    {
      key: "locationId",
      header: "Location",
      hideOnMobile: true,
      render: (row) => (
        <Badge variant="outline" className="text-xs font-normal">
          {row.locationId ? (locationMap[row.locationId] ?? row.locationId) : <span className="text-muted-foreground italic">Unassigned</span>}
        </Badge>
      ),
    },
    {
      key: "isActive",
      header: "Status",
      render: (row) => (
        <Badge variant={row.isActive ? "default" : "secondary"}>
          {row.isActive ? "Active" : "Inactive"}
        </Badge>
      ),
      csvValue: (row) => (row.isActive ? "Active" : "Inactive"),
    },
    {
      key: "actions",
      header: "",
      // Edit/Delete stay icon-only (pencil/trash are self-explanatory) - but
      // the activate/deactivate toggle icon alone reads as unclear (easy to
      // mistake for something else, e.g. a view/eye icon), so that one keeps
      // a text label. The label is hidden below sm so this button doesn't
      // reintroduce the horizontal-scroll problem on narrow/mobile widths;
      // there's ample room for it from sm up.
      render: (row) => (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            title="Edit"
            aria-label="Edit"
            onClick={(e) => { e.stopPropagation(); router.push(`/super-admin/colleges/${row.id}/edit`); }}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2"
            title={row.isActive ? "Deactivate" : "Activate"}
            aria-label={row.isActive ? "Deactivate" : "Activate"}
            loading={toggling === row.id}
            onClick={(e) => { e.stopPropagation(); setConfirmCollege(row); }}
          >
            {row.isActive ? (
              <ToggleRight className="h-4 w-4 text-green-600" />
            ) : (
              <ToggleLeft className="h-4 w-4 text-muted-foreground" />
            )}
            <span className="ml-1 hidden sm:inline">{row.isActive ? "Deactivate" : "Activate"}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-destructive hover:text-destructive"
            title="Delete"
            aria-label="Delete"
            onClick={(e) => { e.stopPropagation(); setDeleteCollege(row); }}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Colleges"
        description="Manage all institutions in the system."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <LoadButton dirty={false} loading={isLoading} onClick={() => void load()} />
            <Button onClick={() => router.push("/super-admin/colleges/new")}>
              <Plus className="h-4 w-4 mr-2" />
              Add College
            </Button>
          </div>
        }
      />

      <SegmentedTabs
        options={[{ key: "list", label: "List" }, { key: "compare", label: "Compare" }]}
        value={view}
        onChange={(k) => setView(k as "list" | "compare")}
      />

      {view === "compare" ? <CollegeCompare /> : (
        <DataTable
          data={colleges.filter((c) => (typeFilter === "All" || c.type === typeFilter) && (categoryFilter === "All" || (c.collegeCategory === "TEST" ? "TEST" : "MAIN") === categoryFilter))}
          columns={columns}
          isLoading={isLoading}
          keyExtractor={(r) => r.id}
          onRowClick={(r) => router.push(`/super-admin/colleges/${r.id}`)}
          searchPlaceholder="Search colleges..."
          searchKeys={["name"] as (keyof CollegeRow)[]}
          filterComponent={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as CollegeCategory | "All")}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Categories</SelectItem>
                  <SelectItem value="MAIN">{COLLEGE_CATEGORY_LABELS.MAIN}</SelectItem>
                  <SelectItem value="TEST">{COLLEGE_CATEGORY_LABELS.TEST}</SelectItem>
                </SelectContent>
              </Select>
              <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as CollegeType | "All")}>
                <SelectTrigger className="w-44">
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Types</SelectItem>
                  {COLLEGE_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>{COLLEGE_TYPE_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          }
          emptyTitle="No colleges yet"
          emptyDescription="Add your first institution to get started"
          emptyAction={
            <Button onClick={() => router.push("/super-admin/colleges/new")}>
              <Building2 className="h-4 w-4 mr-2" />
              Add College
            </Button>
          }
          csvFilename="colleges"
        />
      )}

      {/* Toggle Confirm Dialog */}
      <ConfirmDialog
        open={!!confirmCollege}
        onOpenChange={(open) => !open && setConfirmCollege(null)}
        title={confirmCollege?.isActive ? "Deactivate College?" : "Activate College?"}
        description={
          confirmCollege?.isActive
            ? `Deactivating "${confirmCollege?.name}" will prevent all its users from logging in.`
            : `Activate "${confirmCollege?.name}" to allow its users to log in.`
        }
        confirmLabel={confirmCollege?.isActive ? "Deactivate" : "Activate"}
        variant={confirmCollege?.isActive ? "destructive" : "default"}
        onConfirm={() => { if (confirmCollege) void toggleActive(confirmCollege); }}
      />

      {/* Delete Confirm Dialog */}
      <PasswordConfirmDialog
        open={!!deleteCollege}
        onOpenChange={(open) => !open && setDeleteCollege(null)}
        title="Delete College?"
        description={`This will permanently delete "${deleteCollege?.name}". This cannot be undone. The college must have no users before it can be deleted.`}
        onConfirm={(password) => (deleteCollege ? handleDelete(deleteCollege, password) : Promise.resolve(null))}
      />
    </div>
  );
}
