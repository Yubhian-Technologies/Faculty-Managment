"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, ChevronRight, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Avatar } from "@/components/shared/Avatar";
import { toast } from "@/hooks/useToast";
import { UnitSettings } from "@/components/officeUnits/UnitSettings";
import { UnitHeadCard } from "@/components/officeUnits/UnitHeadCard";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { UnitWorkLinks } from "@/components/officeUnits/UnitWorkLinks";
import { MAX_UNIT_NAME, cleanUnitName } from "@/lib/attendance/officeUnits";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { formatDateTime } from "@/lib/utils";
import { FACULTY_STATUS_LABELS, NON_TECHNICAL_STAFF_DESIGNATION_LABELS } from "@/types";
import type { SupportingStaffMember } from "@/types";

// Staff > Office Units: a card per office section (the built-in ones and the college's own, such as IQAC). Opening a card
// lists its people (?unit=<name>, so Back from a profile returns to the same unit), and each person opens their profile.
const SUGGESTIONS = ["IQAC", "Accounts", "Administration", "Admissions", "Hostel", "Transport", "Stores"];
const PAGE_PATH = "/college-office/office-units";
const STAFF_PATH = "/college-office/non-technical-staff";

interface UnitsData { units: string[]; builtIn: string[]; updatedAt: string | null; updatedByName: string | null }

const sameName = (a: string | undefined, b: string) => cleanUnitName(a).toLowerCase() === b.toLowerCase();
const designationLabel = (d: string) => (NON_TECHNICAL_STAFF_DESIGNATION_LABELS as Record<string, string>)[d] ?? d;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(url);
  return res.json() as Promise<T>;
}

export function OfficeUnitsCard() {
  const searchParams = useSearchParams();
  const openUnit = searchParams.get("unit");
  const tab = searchParams.get("tab") === "settings" ? "settings" : "staff";
  const queryClient = useQueryClient();
  const unitsQuery = useQuery({ queryKey: ["office-units"], queryFn: () => getJson<UnitsData>("/api/college/settings/office-units") });
  const staffQuery = useQuery({
    queryKey: ["office-units-staff"],
    queryFn: async () => (await getJson<{ staff: SupportingStaffMember[] }>("/api/college/supporting-staff")).staff,
  });

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const data = unitsQuery.data;
  const staff = staffQuery.data ?? [];
  const custom = data?.units ?? [];
  const builtIn = data?.builtIn ?? [];
  const allUnits = [...builtIn, ...custom];
  const membersOf = (unit: string) => staff
    .filter((s) => sameName(s.department, unit))
    .sort((a, b) => supportingStaffDisplayName(a).localeCompare(supportingStaffDisplayName(b)));
  const isTaken = (name: string) => allUnits.some((u) => u.toLowerCase() === name.toLowerCase());

  async function save(units: string[], done: string): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch("/api/college/settings/office-units", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ units }) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the office units." }); return false; }
      await queryClient.invalidateQueries({ queryKey: ["office-units"] });
      toast({ variant: "success", title: done });
      return true;
    } catch {
      toast({ variant: "destructive", title: "Unable to save the office units." });
      return false;
    } finally { setSaving(false); }
  }

  async function addUnit() {
    const name = cleanUnitName(draft);
    if (!name) return;
    if (isTaken(name)) { toast({ variant: "destructive", title: `"${name}" is already a unit.` }); return; }
    if (await save([...custom, name], "Unit added.")) { setAdding(false); setDraft(""); }
  }

  async function removeUnit(name: string) {
    if (await save(custom.filter((u) => u !== name), "Unit removed.")) {
      setRemoving(null);
      window.history.replaceState(null, "", PAGE_PATH);
    }
  }

  const failed = unitsQuery.isError || staffQuery.isError;
  const loading = unitsQuery.isLoading || staffQuery.isLoading;

  if (failed) {
    return (
      <>
        <PageHeader title="Office Units" />
        <EmptyState title="Unable to load the office units." description="Try again; if it continues, contact the administrator."
          action={<Button variant="outline" onClick={() => { void unitsQuery.refetch(); void staffQuery.refetch(); }}>Try Again</Button>} />
      </>
    );
  }

  // One unit: its people.
  const unit = openUnit ? allUnits.find((u) => sameName(openUnit, u)) : undefined;
  if (openUnit && !loading) {
    const members = unit ? membersOf(unit) : [];
    return (
      <>
        <PageHeader
          title={unit ?? "Unit Not Found"}
          description={unit ? `${members.length} staff member${members.length === 1 ? "" : "s"}` : "It may have been removed."}
          actions={
            <>
              <Button variant="outline" size="sm" asChild><Link href={PAGE_PATH}><ArrowLeft className="mr-1 h-4 w-4" />All Units</Link></Button>
              {unit && custom.includes(unit) && members.length === 0 && (
                <Button variant="outline" size="sm" onClick={() => setRemoving(unit)}><Trash2 className="mr-1 h-4 w-4" />Remove Unit</Button>
              )}
              <Button size="sm" asChild><Link href={`${STAFF_PATH}/new`}><Plus className="mr-1 h-4 w-4" />Add Staff</Link></Button>
            </>
          }
        />
        {unit && <UnitHeadCard key={`head-${unit}`} unit={unit} members={members} />}
        {unit && (
          <SegmentedTabs className="mb-6" value={tab} options={[
            { key: "staff", label: "Staff", href: `${PAGE_PATH}?unit=${encodeURIComponent(unit)}` },
            { key: "settings", label: "Settings", href: `${PAGE_PATH}?unit=${encodeURIComponent(unit)}&tab=settings` },
          ]} />
        )}
        {unit && tab === "settings" && <UnitSettings key={unit} unit={unit} />}
        {unit && tab === "staff" && members.length === 0 && (
          <EmptyState icon={<Building2 className="h-6 w-6" />} title="No Staff in This Unit" description={`Add a staff member and select ${unit} as their Department.`} />
        )}
        {tab === "staff" && members.length > 0 && (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {members.map((s) => {
              const name = supportingStaffDisplayName(s);
              return (
                <li key={s.id}>
                  <Link href={`${STAFF_PATH}/${s.id}`} className="flex h-full gap-3 rounded-lg border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Avatar name={name} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="truncate font-medium text-foreground">{name || "No name on file"}</p>
                      <p className="truncate text-sm text-muted-foreground">{designationLabel(s.designation)}{s.employeeId ? ` · ${s.employeeId}` : ""}</p>
                      {s.mobileNo && <p className="truncate text-sm text-muted-foreground">{s.mobileNo}</p>}
                      {s.collegeEmail && <p className="truncate text-sm text-muted-foreground">{s.collegeEmail}</p>}
                      {s.status !== "ACTIVE" && <Badge variant="secondary">{FACULTY_STATUS_LABELS[s.status] ?? s.status}</Badge>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <ConfirmDialog
          open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }}
          title="Remove Unit" description={`${removing ?? ""} will no longer appear in the Department list.`}
          confirmLabel="Remove" variant="destructive" loading={saving}
          onConfirm={() => { if (removing) void removeUnit(removing); }}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Office Units"
        description="Select a unit to see its staff."
        actions={<Button size="sm" onClick={() => setAdding(true)} disabled={loading}><Plus className="mr-1 h-4 w-4" />Add Unit</Button>}
      />
      <div className="mb-6 empty:hidden"><UnitWorkLinks /></div>
      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-28 animate-pulse rounded-lg border bg-muted/40" />)}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {allUnits.map((u) => {
            const members = membersOf(u);
            return (
              <li key={u}>
                <Link href={`${PAGE_PATH}?unit=${encodeURIComponent(u)}`} className="flex h-full flex-col gap-4 rounded-lg border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex items-center gap-3">
                    <span className="rounded-md bg-primary/10 p-2 text-primary"><Building2 className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1 truncate text-base font-semibold text-foreground">{u}</span>
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    <span className="text-2xl font-semibold text-foreground">{members.length}</span> staff member{members.length === 1 ? "" : "s"}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {data?.updatedAt && (
        <p className="mt-4 text-xs text-muted-foreground">Units last changed {formatDateTime(new Date(data.updatedAt))}{data.updatedByName ? ` by ${data.updatedByName}` : ""}.</p>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Unit</DialogTitle>
            <DialogDescription>An office section that is not an academic department.</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void addUnit(); }}>
            <div className="space-y-2">
              <Label htmlFor="unit-name">Unit Name</Label>
              <Input id="unit-name" value={draft} maxLength={MAX_UNIT_NAME} onChange={(e) => setDraft(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.filter((s) => !isTaken(s)).map((s) => (
                  <button key={s} type="button" className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:bg-muted" onClick={() => setDraft(s)}>{s}</button>
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button type="submit" loading={saving} disabled={!cleanUnitName(draft)}>Add Unit</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
