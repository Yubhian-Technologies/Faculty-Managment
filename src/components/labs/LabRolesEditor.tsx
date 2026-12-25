"use client";

import { useEffect, useState } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { DEFAULT_LAB_ROLES, MAX_LAB_ROLES } from "@/types";
import { labsApi } from "@/components/labs/labsApi";

// The roles a department uses for its labs. Starts with Lab In-charge and Lab Programmer; the HOD can add (say) a
// Lab Assistant, rename a role, or remove one nobody holds. A renamed role keeps the people already in it.

interface Draft { key?: string; label: string; allows: string }

const AUDIENCES = [
  { value: "FACULTY", label: "Faculty" },
  { value: "SUPPORTING_STAFF", label: "Supporting Staff" },
  { value: "ANY", label: "Faculty or Supporting Staff" },
] as const;

const fromDefaults = (): Draft[] => DEFAULT_LAB_ROLES.map((r) => ({ key: r.key, label: r.label, allows: r.allows }));

export function LabRolesEditor({ department, onSaved }: { department: string; onSaved?: () => void }) {
  const [roles, setRoles] = useState<Draft[] | null>(null);
  const [saved, setSaved] = useState("");
  const [isDefault, setIsDefault] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setRoles(null);
    setError("");
    labsApi.roles(department)
      .then((r) => {
        if (cancelled) return;
        const list = r.roles.map((x) => ({ key: x.key, label: x.label, allows: x.allows }));
        setRoles(list);
        setSaved(JSON.stringify(list));
        setIsDefault(r.isDefault);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [department]);

  const dirty = roles !== null && JSON.stringify(roles) !== saved;
  const update = (i: number, patch: Partial<Draft>) => setRoles((rs) => (rs ? rs.map((r, j) => (j === i ? { ...r, ...patch } : r)) : rs));

  async function save() {
    if (!roles) return;
    setBusy(true);
    setError("");
    try {
      const out = await labsApi.saveRoles(department, roles);
      const list = out.roles.map((x) => ({ key: x.key, label: x.label, allows: x.allows }));
      setRoles(list);
      setSaved(JSON.stringify(list));
      setIsDefault(false);
      toast({ variant: "success", title: "Lab roles saved." });
      onSaved?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Lab Roles - {department}</CardTitle>
        <CardDescription>
          Each lab can name people for these roles. {isDefault ? "These are the standard roles; change them to suit the department." : "Renaming a role keeps the people already in it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {roles === null && !error && <p className="text-sm text-muted-foreground" role="status">Loading roles...</p>}
        {roles?.map((r, i) => (
          <div key={r.key ?? `new-${i}`} className="grid items-end gap-2 sm:grid-cols-[1fr_16rem_auto]">
            <div className="space-y-1">
              <Label className="text-xs" htmlFor={`role-${i}`}>Role Name</Label>
              <Input id={`role-${i}`} value={r.label} maxLength={40} onChange={(e) => update(i, { label: e.target.value })} placeholder="Lab Assistant" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Who Can Hold It</Label>
              <Select value={r.allows} onValueChange={(v) => update(i, { allows: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{AUDIENCES.map((a) => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button variant="ghost" size="icon" aria-label={`Remove ${r.label || "role"}`} disabled={roles.length <= 1} onClick={() => setRoles((rs) => (rs ? rs.filter((_, j) => j !== i) : rs))}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}

        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button variant="outline" size="sm" disabled={!roles || roles.length >= MAX_LAB_ROLES} onClick={() => setRoles((rs) => (rs ? [...rs, { label: "", allows: "ANY" }] : rs))}>
            <Plus className="h-4 w-4" />Add Role
          </Button>
          <Button variant="ghost" size="sm" disabled={!roles} onClick={() => setRoles(fromDefaults())}>
            <RotateCcw className="h-4 w-4" />Use Standard Roles
          </Button>
          <Button className="ml-auto" size="sm" onClick={() => void save()} loading={busy} disabled={!dirty}>Save Roles</Button>
        </div>
      </CardContent>
    </Card>
  );
}
