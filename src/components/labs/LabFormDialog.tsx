"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { roleAcceptsPerson } from "@/lib/labs/roles";
import type { Lab, LabPersonType, LabRoleDefinition } from "@/types";
import { labsApi, type LabInput, type LabPerson } from "@/components/labs/labsApi";

// Create or edit one lab: its name and room, who looks after it (one list per role, several people allowed),
// and which other departments may use it. Roles and people are read for the lab's OWN department, so an HOD
// who runs several departments gets each one's own role list.

interface Staffer { personType: LabPersonType; personId: string; personName: string }

interface Props {
  /** The lab being edited, or null to add one. */
  lab: Lab | null;
  /** The owning department (fixed once a lab exists). */
  department: string;
  /** Every department in the college, for "Share with". */
  allDepartments: string[];
  onOpenChange: (open: boolean) => void;
  onSaved: (lab: Lab) => void;
}

export function LabFormDialog({ lab, department, allDepartments, onOpenChange, onSaved }: Props) {
  const [name, setName] = useState(lab?.name ?? "");
  const [roomCode, setRoomCode] = useState(lab?.roomCode ?? "");
  const [capacity, setCapacity] = useState(lab?.capacity ? String(lab.capacity) : "");
  const [sharedWith, setSharedWith] = useState<string[]>(lab?.sharedWith ?? []);
  const [staff, setStaff] = useState<Record<string, Staffer[]>>(() => {
    const out: Record<string, Staffer[]> = {};
    for (const s of lab?.staff ?? []) (out[s.roleKey] ??= []).push({ personType: s.personType, personId: s.personId, personName: s.personName });
    return out;
  });
  const [roles, setRoles] = useState<LabRoleDefinition[] | null>(null);
  const [people, setPeople] = useState<LabPerson[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([labsApi.roles(department), labsApi.people(department)])
      .then(([r, p]) => { if (!cancelled) { setRoles(r.roles); setPeople(p.people); } })
      .catch((e: Error) => { if (!cancelled) setLoadError(e.message); });
    return () => { cancelled = true; };
  }, [department]);

  const shareOptions = useMemo(() => allDepartments.filter((d) => d !== department), [allDepartments, department]);

  function addPerson(roleKey: string, id: string) {
    const person = people?.find((p) => p.id === id);
    if (!person) return;
    setStaff((s) => ({ ...s, [roleKey]: [...(s[roleKey] ?? []), { personType: person.type, personId: person.id, personName: person.name }] }));
  }
  const removePerson = (roleKey: string, id: string) => setStaff((s) => ({ ...s, [roleKey]: (s[roleKey] ?? []).filter((p) => p.personId !== id) }));

  async function save() {
    if (!name.trim()) { setError("Enter the lab name."); return; }
    const cap = capacity.trim() ? Number(capacity) : null;
    if (cap !== null && (!Number.isInteger(cap) || cap < 1)) { setError("Enter the capacity as a whole number, or leave it empty."); return; }
    setError("");
    const input: LabInput = {
      name: name.trim(),
      roomCode: roomCode.trim(),
      capacity: cap,
      sharedWith,
      staff: Object.entries(staff).flatMap(([roleKey, list]) => list.map((p) => ({ roleKey, ...p }))),
    };
    setBusy(true);
    try {
      const saved = lab ? await labsApi.update(lab.id, input) : await labsApi.create(department, input);
      toast({ variant: "success", title: lab ? "Lab updated." : "Lab added." });
      onSaved(saved.lab);
      onOpenChange(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{lab ? "Edit Lab" : "Add Lab"}</DialogTitle>
          <DialogDescription>{department}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="lab-name">Lab Name *</Label>
              <Input id="lab-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Data Analytics Lab" maxLength={80} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lab-room">Room</Label>
              <Input id="lab-room" value={roomCode} onChange={(e) => setRoomCode(e.target.value)} placeholder="C-307" maxLength={20} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lab-capacity">Seats</Label>
              <Input id="lab-capacity" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value.replace(/\D/g, ""))} placeholder="60" />
            </div>
          </div>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Lab Staff</legend>
            {loadError ? (
              <p className="text-sm text-destructive" role="alert">{loadError}</p>
            ) : roles === null || people === null ? (
              <p className="text-sm text-muted-foreground" role="status">Loading roles and staff...</p>
            ) : (
              roles.map((role) => {
                const chosen = staff[role.key] ?? [];
                const taken = new Set(chosen.map((p) => p.personId));
                const options = people.filter((p) => roleAcceptsPerson(role, p.type) && !taken.has(p.id));
                return (
                  <div key={role.key} className="space-y-1.5 rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">{role.label}</Label>
                      <span className="text-[11px] text-muted-foreground">{role.allows === "FACULTY" ? "Faculty" : role.allows === "SUPPORTING_STAFF" ? "Supporting Staff" : "Faculty or Supporting Staff"}</span>
                    </div>
                    {chosen.length > 0 && (
                      <ul className="flex flex-wrap gap-1.5">
                        {chosen.map((p) => (
                          <li key={p.personId} className="flex items-center gap-1 rounded-full border bg-muted px-2.5 py-0.5 text-xs">
                            {p.personName}
                            <button type="button" aria-label={`Remove ${p.personName} from ${role.label}`} className="rounded-full p-0.5 hover:bg-background" onClick={() => removePerson(role.key, p.personId)}>
                              <X className="h-3 w-3" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Select value="" onValueChange={(id) => addPerson(role.key, id)} disabled={options.length === 0}>
                      <SelectTrigger aria-label={`Add ${role.label}`}>
                        <SelectValue placeholder={options.length === 0 ? "No one left to add" : `Add ${role.label}`} />
                      </SelectTrigger>
                      <SelectContent>
                        {options.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}{p.employeeId ? ` (${p.employeeId})` : ""}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })
            )}
          </fieldset>

          {shareOptions.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Share With Other Departments</legend>
              <p className="text-xs text-muted-foreground">A department you share with can choose this lab in its own timetable. By default a lab is used by {department} only.</p>
              <div className="grid max-h-40 gap-1.5 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                {shareOptions.map((d) => (
                  <label key={d} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={sharedWith.includes(d)} onCheckedChange={(c) => setSharedWith((s) => (c ? [...s, d] : s.filter((x) => x !== d)))} />
                    <span className="truncate">{d}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} loading={busy}>{lab ? "Save Changes" : "Add Lab"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
