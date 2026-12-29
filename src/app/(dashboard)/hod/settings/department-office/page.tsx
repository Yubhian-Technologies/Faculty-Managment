"use client";

import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserCog, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Avatar } from "@/components/shared/Avatar";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { DepartmentOfficeAccessCard } from "@/components/departments/DepartmentOfficeAccessCard";
import { DelegateModulesDialog } from "@/components/departments/DelegateModulesDialog";
import type { OfficeModuleGroup } from "@/lib/departments/officeAccess";
import { useAuthStore } from "@/store/authStore";
import type { FMSUser } from "@/types";

// Where an HOD appoints their department's office delegates - logins with the
// SAME authority they have over this department (see UserRole's DEPARTMENT_OFFICE
// doc), narrowed per person to the modules each one looks after. A department can
// have several, so the office work is divided between them.
//
// Reachable only by the real HOD: a Department Office head's own session reads
// "HOD" everywhere, so navConfig hides this item from them via hideForRealRoles
// and both API routes refuse them outright. Appointing a successor is the one
// thing that stays with the HOD - otherwise the appointee could replace the
// person who appointed them.
export default function DepartmentOfficePage() {
  const currentUser = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const [isCreating, setIsCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [removing, setRemoving] = useState<FMSUser | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [editing, setEditing] = useState<FMSUser | null>(null);

  const [pickedUid, setPickedUid] = useState("");

  // react-query rather than a load-in-an-effect, matching the other pages that
  // read this endpoint - it also keeps this file free of the
  // setState-directly-in-an-effect the React Compiler lint rejects.
  const { data: holders = [], isLoading } = useQuery({
    queryKey: ["hod-department-office"],
    queryFn: async () => {
      // Scoped server-side to this HOD's own department(s), so no client-side
      // filter is needed - see the HOD branch of /api/college/users GET.
      const res = await fetch("/api/college/users?role=DEPARTMENT_OFFICE");
      const data = await res.json() as { users?: FMSUser[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load");
      return (data.users ?? []).filter((u) => u.isActive !== false);
    },
  });

  // Each delegate's own module list (null = follows the department's list) + the module catalog.
  const { data: access } = useQuery({
    queryKey: ["hod-department-office-access"],
    queryFn: async () => {
      const res = await fetch("/api/college/department-office/access", { cache: "no-store" });
      const json = (await res.json()) as { hrefs: string[] | null; members?: Record<string, string[] | null>; catalog: OfficeModuleGroup[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load");
      return json;
    },
  });

  // The department's own teaching faculty - who the post can be given to.
  // Already scoped server-side to this HOD's department(s), same as the
  // holder query above, so there is nothing to filter here.
  const { data: faculty = [] } = useQuery({
    queryKey: ["hod-department-faculty"],
    queryFn: async () => {
      const res = await fetch("/api/college/users?role=PANEL_MEMBER");
      const data = await res.json() as { users?: FMSUser[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load");
      // A RESIGNED/RETIRED person (flagged by the API in read-only-access colleges) can no longer be given the post.
      return (data.users ?? []).filter((u) => u.isActive !== false && !u.facultyExited);
    },
    enabled: showCreate,
  });

  // Employee IDs live on the faculty REGISTER, not on the login: only 113 of
  // 372 faculty logins carry one of their own, while 254 of the remaining 259
  // have it on their facultyMembers record. Reading just the login left most
  // of the dropdown unlabelled. The login list above still decides who can be
  // appointed - the server validates against exactly that - this only fills in
  // the label.
  const { data: employeeIdByUid = new Map<string, string>() } = useQuery({
    queryKey: ["hod-department-faculty-ids"],
    queryFn: async () => {
      const res = await fetch("/api/college/faculty?scope=own&availableOnly=true");
      const data = await res.json() as { faculty?: { userUid?: string; employeeId?: string }[] };
      const byUid = new Map<string, string>();
      for (const f of data.faculty ?? []) {
        if (f.userUid && f.employeeId?.trim()) byUid.set(f.userUid, f.employeeId.trim());
      }
      return byUid;
    },
    enabled: showCreate,
  });

  // The department's Technical supporting staff with a login (Lab Assistant, Programmer ...) can hold the post too.
  // HOD callers get only their own departments' Technical staff from this endpoint.
  const { data: staff = [] } = useQuery({
    queryKey: ["hod-department-technical-staff"],
    queryFn: async () => {
      const res = await fetch("/api/college/supporting-staff");
      if (!res.ok) return [];
      const data = await res.json() as { staff?: { userUid?: string; legalName?: string; name?: string; employeeId?: string; designation?: string; status?: string; staffCategory?: string }[] };
      return (data.staff ?? [])
        .filter((x) => x.userUid && x.staffCategory === "TECHNICAL" && x.status !== "RESIGNED" && x.status !== "RETIRED")
        .map((x) => ({ uid: x.userUid as string, name: x.legalName || x.name || "", employeeId: x.employeeId ?? "", designation: x.designation ?? "" }));
    },
    enabled: showCreate,
  });

  const load = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["hod-department-office"] }),
    [queryClient]
  );

  // The post goes to someone who already works here, on the login they
  // already sign in with - no second account, no temporary password to pass
  // along. The server records it on their own `seatRoles`, the same way an
  // HOD's own seat is recorded.
  async function handleAppoint() {
    if (!pickedUid) {
      toast({ variant: "destructive", title: "Select a faculty or staff member." });
      return;
    }
    const picked = faculty.find((f) => f.uid === pickedUid) ?? staff.find((f) => f.uid === pickedUid);
    setIsCreating(true);
    try {
      const res = await fetch("/api/college/department-office", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The department is deliberately not sent - the server takes it from
        // this HOD's own scope, so the post can never land on another one.
        body: JSON.stringify({ uid: pickedUid }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to appoint");
      toast({
        variant: "success",
        title: `${picked?.name ?? "They"} is now a Department Office delegate`,
        description: "Choose the modules they look after. Until then they see the department's list.",
      });
      setShowCreate(false);
      const appointedUid = pickedUid;
      setPickedUid("");
      await load();
      const appointed = queryClient.getQueryData<FMSUser[]>(["hod-department-office"])?.find((u) => u.uid === appointedUid);
      await queryClient.invalidateQueries({ queryKey: ["hod-department-office-access"] });
      if (appointed) setEditing(appointed);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to appoint" });
    } finally {
      setIsCreating(false);
    }
  }

  // Takes the post away, not the person's access: a faculty member keeps their
  // own login and carries on teaching. (A standalone login left over from when
  // this post meant its own account IS the role, so the server deactivates
  // that one instead - never deletes it, since it is referenced by whatever
  // they approved while in post.) Frees the department to appoint someone new.
  async function handleRemove() {
    const holder = removing;
    if (!holder) return;
    setIsRemoving(true);
    try {
      const res = await fetch("/api/college/department-office", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid: holder.uid }),
      });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to remove");
      toast({
        variant: "success",
        title: `${holder.name} is no longer a Department Office delegate`,
        description: "Their modules are taken away.",
      });
      setRemoving(null);
      await load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to remove" });
    } finally {
      setIsRemoving(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Department Office Management"
        description="Appoint Department Office delegates and assign each the modules they will handle, distributing the office workload among them."
        actions={
          !isLoading ? (
            <Button onClick={() => setShowCreate(true)}>
              <Plus className="h-4 w-4 mr-2" />Add Delegate
            </Button>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="p-4">
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : holders.length > 0 ? (
            <ul className="divide-y">
              {holders.map((holder) => {
                const own = access?.members?.[holder.uid] ?? null;
                const allCount = access?.catalog.flatMap((g) => g.items).length ?? 0;
                const count = (own ?? access?.hrefs ?? null)?.length ?? allCount;
                return (
                  <li key={holder.uid} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar name={holder.name} photoUrl={holder.profilePhotoUrl} size="sm" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-medium leading-tight truncate">{holder.name}</p>
                          <Badge variant="secondary">Department Office</Badge>
                          <Badge variant="outline">
                            {access ? `${count} of ${allCount} modules${own ? "" : " (department list)"}` : "Modules"}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          {holder.collegeEmail || holder.email}
                          {holder.department ? ` · ${holder.department}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button size="sm" variant="outline" disabled={!access} onClick={() => setEditing(holder)}>Modules</Button>
                      <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setRemoving(holder)}>
                        Remove
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="py-8 text-center">
              <UserCog className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
              <p className="text-sm font-medium">No Department Office Delegates Yet</p>
              <p className="text-xs text-muted-foreground mt-1">
                {currentUser?.department
                  ? `Appoint delegates for the ${currentUser.department.replace(/\s+department$/i, "")} department and assign each the modules they will handle.`
                  : "Appoint delegates to share your department's office work."}
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 text-xs text-muted-foreground space-y-1">
          <p className="font-medium text-foreground">Responsibilities and Access</p>
          <p>
            Manage departmental faculty and supporting staff, sections, students, subjects, teaching assignments,
            timetables, leave approvals, attendance, budgets, indents, and recruitment activities.
          </p>
          <p className="pt-1">
            <span className="font-medium text-foreground">Restricted Actions:</span> Only the Head of the Department (HOD) can
            appoint or remove Department Office delegates and assign or remove Sub-HODs.
          </p>
        </CardContent>
      </Card>

      <Dialog open={showCreate} onOpenChange={(open) => { setShowCreate(open); if (!open) setPickedUid(""); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Department Office Delegate</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="do-faculty">Faculty or Technical Staff *</Label>
              <PersonSearchSelect value={pickedUid} placeholder="Select a person"
                options={[
                  ...faculty.filter((f) => !holders.some((h) => h.uid === f.uid)).map((f) => { const employeeId = f.employeeId?.trim() || employeeIdByUid.get(f.uid); return { value: f.uid, label: `${f.name}${employeeId ? ` (${employeeId})` : ""}`, hint: "Faculty" }; }),
                  ...staff.filter((f) => !holders.some((h) => h.uid === f.uid)).map((f) => ({ value: f.uid, label: `${f.name}${f.employeeId ? ` (${f.employeeId})` : ""}${f.designation ? ` · ${f.designation}` : ""}`, hint: "Technical Staff" })),
                ]} onValueChange={setPickedUid} />
              {faculty.length === 0 && staff.length === 0 && (
                <p className="text-xs text-muted-foreground">No faculty or Technical staff with a login in this department yet.</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">They keep their own login and their own work (and daily check-in); the modules you choose for them appear alongside it, with the same access you have.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button type="button" loading={isCreating} disabled={!pickedUid} onClick={() => void handleAppoint()}>
              Appoint
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title={`Remove ${removing?.name ?? "this person"} as a Department Office delegate?`}
        description="They lose the department's modules immediately and go back to their own faculty access. Their past approvals and records are kept. The other delegates are not affected."
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleRemove()}
        loading={isRemoving}
      />

      {holders.length > 0 && <DepartmentOfficeAccessCard />}

      {editing && access && (
        <DelegateModulesDialog
          key={editing.uid}
          open
          onOpenChange={(open) => { if (!open) setEditing(null); }}
          uid={editing.uid}
          name={editing.name}
          catalog={access.catalog}
          current={access.members?.[editing.uid] ?? null}
          departmentHrefs={access.hrefs}
        />
      )}
    </div>
  );
}
