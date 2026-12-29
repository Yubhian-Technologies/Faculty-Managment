"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FlaskConical, Pencil, Plus, Power, Trash2, Users } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { useAuthStore } from "@/store/authStore";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import type { Lab } from "@/types";
import { labsApi, type LabListResponse } from "@/components/labs/labsApi";
import { LabFormDialog } from "@/components/labs/LabFormDialog";
import { LabRolesEditor } from "@/components/labs/LabRolesEditor";
import { LabScheduleView } from "@/components/labs/LabScheduleView";
import { cn } from "@/lib/utils";

// Department > Labs for an HOD (and the Principal / VP): add labs, name who looks after each, choose which other
// departments may use them, set the roles, and see the weekly schedule. Every change is checked again on the server.

type Tab = "labs" | "roles" | "schedule";
const TABS: { id: Tab; label: string }[] = [
  { id: "labs", label: "Labs" },
  { id: "roles", label: "Lab Roles" },
  { id: "schedule", label: "Weekly Schedule" },
];

const labTitle = (l: Pick<Lab, "name" | "roomCode">) => (l.roomCode ? `${l.roomCode} ${l.name}` : l.name);

export function LabsWorkspace() {
  const role = useAuthStore((s) => s.user?.role);
  const myDepartments = useMyDepartments();
  const [allDepartments, setAllDepartments] = useState<string[]>([]);
  const [department, setDepartment] = useState("");
  const [tab, setTab] = useState<Tab>("labs");
  const [list, setList] = useState<LabListResponse | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<Lab | "new" | null>(null);
  const [deleting, setDeleting] = useState<Lab | null>(null);
  const [busyId, setBusyId] = useState("");

  // The college's departments (for "Share with" and, for the Principal, the department picker).
  useEffect(() => {
    let cancelled = false;
    fetchDepartments()
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { departments?: { name: string }[] } | null) => { if (!cancelled) setAllDepartments((j?.departments ?? []).map((d) => d.name).sort((a, b) => a.localeCompare(b))); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  // What the signed-in person may switch between: an HOD, their own departments; the Principal, all of them.
  const choices = useMemo(() => (role === "HOD" ? myDepartments : allDepartments), [role, myDepartments, allDepartments]);
  useEffect(() => {
    if (!department && choices.length > 0) setDepartment(choices[0]);
  }, [choices, department]);

  const load = useCallback(async (dept: string) => {
    setError("");
    try {
      setList(await labsApi.list({ department: dept, includeInactive: true }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    if (department) { setList(null); void load(department); }
  }, [department, load]);

  async function toggleActive(lab: Lab) {
    setBusyId(lab.id);
    try {
      await labsApi.update(lab.id, { isActive: !lab.isActive });
      toast({ variant: "success", title: lab.isActive ? "Lab deactivated." : "Lab activated." });
      await load(department);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to update the lab.", description: (e as Error).message });
    } finally {
      setBusyId("");
    }
  }

  async function remove(lab: Lab) {
    setBusyId(lab.id);
    try {
      await labsApi.remove(lab.id);
      toast({ variant: "success", title: "Lab deleted." });
      setDeleting(null);
      await load(department);
    } catch (e) {
      setDeleting(null);
      toast({ variant: "destructive", title: "Unable to delete the lab.", description: (e as Error).message });
    } finally {
      setBusyId("");
    }
  }

  const owned = (list?.labs ?? []).filter((l) => l.department === department);
  const sharedIn = (list?.labs ?? []).filter((l) => l.department !== department);

  return (
    <div>
      <PageHeader
        title="Lab Occupations"
        description="Add your department’s laboratories, specify the faculty member in charge of each, and check their availability."
        actions={
          choices.length > 1 ? (
            <div className="flex items-center gap-2">
              <Label className="text-xs">Department</Label>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger className="w-64"><SelectValue placeholder="Select a department" /></SelectTrigger>
                <SelectContent>{choices.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          ) : undefined
        }
      />

      <div className="mb-4 flex gap-1 border-b" role="tablist" aria-label="Labs sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors", tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!department ? (
        <p className="text-sm text-muted-foreground" role="status">{choices.length === 0 && allDepartments.length > 0 ? "No department is assigned to you yet." : "Loading..."}</p>
      ) : tab === "schedule" ? (
        <LabScheduleView initialDepartment={department} emptyHint="Add a lab on the Labs tab first." />
      ) : tab === "roles" ? (
        <LabRolesEditor department={department} onSaved={() => void load(department)} />
      ) : error ? (
        <div className="space-y-3 rounded-md border border-destructive/30 bg-destructive/5 p-4" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          <Button size="sm" variant="outline" onClick={() => void load(department)}>Try again</Button>
        </div>
      ) : !list ? (
        <p className="text-sm text-muted-foreground" role="status">Loading labs...</p>
      ) : (
        <div className="space-y-6">
          <div className="flex justify-end">
            <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Add Lab</Button>
          </div>

          {owned.length === 0 ? (
            <div className="rounded-md border border-dashed p-8 text-center">
              <FlaskConical className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium">{department} has no labs yet.</p>
              <p className="mt-1 text-sm text-muted-foreground">Add each laboratory once. Then choose it when you place a practical subject in the timetable.</p>
              <Button className="mt-3" onClick={() => setEditing("new")}><Plus className="h-4 w-4" />Add the first lab</Button>
            </div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {owned.map((lab) => (
                <LabCard key={lab.id} lab={lab} busy={busyId === lab.id} onEdit={() => setEditing(lab)} onToggle={() => void toggleActive(lab)} onDelete={() => setDeleting(lab)} />
              ))}
            </div>
          )}

          {sharedIn.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">Shared With {department}</h2>
              <p className="text-xs text-muted-foreground">Other departments own these labs. You can choose them in your timetable; they change them.</p>
              <div className="grid gap-3 lg:grid-cols-2">
                {sharedIn.map((lab) => <LabCard key={lab.id} lab={lab} readOnly />)}
              </div>
            </section>
          )}
        </div>
      )}

      {editing && (
        <LabFormDialog
          lab={editing === "new" ? null : editing}
          department={editing === "new" ? department : editing.department}
          allDepartments={allDepartments}
          onOpenChange={(o) => { if (!o) setEditing(null); }}
          onSaved={() => void load(department)}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        title="Delete Lab"
        description={deleting ? `Delete ${labTitle(deleting)}? A lab that is used in the timetable cannot be deleted; deactivate it instead.` : undefined}
        confirmLabel="Delete"
        variant="destructive"
        loading={deleting !== null && busyId === deleting.id}
        onConfirm={() => (deleting ? remove(deleting) : undefined)}
      />
    </div>
  );
}

interface LabCardProps {
  lab: Lab;
  readOnly?: boolean;
  busy?: boolean;
  onEdit?: () => void;
  onToggle?: () => void;
  onDelete?: () => void;
}

function LabCard({ lab, readOnly, busy, onEdit, onToggle, onDelete }: LabCardProps) {
  const byRole = new Map<string, string[]>();
  for (const s of lab.staff) byRole.set(s.roleLabel, [...(byRole.get(s.roleLabel) ?? []), s.personName]);
  return (
    <Card className={cn(!lab.isActive && "opacity-70")}>
      <CardContent className="space-y-3 pt-5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 font-semibold"><FlaskConical className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{labTitle(lab)}</span></h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{readOnly ? `Owned by ${lab.department}` : lab.capacity ? `${lab.capacity} seats` : "Seats not set"}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            {!lab.isActive && <Badge variant="secondary">Inactive</Badge>}
            {lab.sharedWith.length > 0 && <Badge variant="outline" title={lab.sharedWith.join(", ")}><Users className="mr-1 h-3 w-3" />Shared with {lab.sharedWith.length}</Badge>}
          </div>
        </div>

        {byRole.size === 0 ? (
          <p className="text-xs text-muted-foreground">No staff named yet.</p>
        ) : (
          <dl className="space-y-1 text-sm">
            {[...byRole].map(([roleLabel, names]) => (
              <div key={roleLabel} className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{roleLabel}:</dt>
                <dd className="font-medium">{names.join(", ")}</dd>
              </div>
            ))}
          </dl>
        )}

        {!readOnly && (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button size="sm" variant="outline" onClick={onEdit} disabled={busy}><Pencil className="h-4 w-4" />Edit</Button>
            <Button size="sm" variant="outline" onClick={onToggle} loading={busy}><Power className="h-4 w-4" />{lab.isActive ? "Deactivate" : "Activate"}</Button>
            <Button size="sm" variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={onDelete} disabled={busy}><Trash2 className="h-4 w-4" />Delete</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
