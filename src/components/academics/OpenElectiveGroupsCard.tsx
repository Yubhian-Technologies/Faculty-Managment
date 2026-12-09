"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { Copy, Pencil, Plus } from "lucide-react";
import type { Subject } from "@/types";
import { ELECTIVE_LABELS, groupCategory, type ElectiveCategory } from "@/lib/openElectives/groupRules";

interface Group { id: string; name: string; catalogId: string; regulation: string; category?: ElectiveCategory; subjectIds: string[] }

// Curriculum > Subjects > Open Electives: the Dean groups the course's OEC subjects (OE-I = S1..S4).
// Putting a group's subjects into departments is the existing Assign tab - "Copy Codes" hands it the list.
export function OpenElectiveGroupsCard({ catalogId, regulation }: { catalogId: string; regulation: string }) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [editing, setEditing] = useState<{ id?: string; name: string; category: ElectiveCategory; ids: Set<string> } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [g, s] = await Promise.all([
        fetch("/api/college/open-elective-groups").then((r) => r.json()),
        fetch(`/api/college/subjects?${new URLSearchParams({ catalogId, regulation })}`).then((r) => r.json()),
      ]);
      setGroups(((g.groups ?? []) as Group[]).filter((x) => x.catalogId === catalogId && x.regulation === regulation));
      setSubjects(((s.subjects ?? []) as Subject[]).filter((x) => x.category === "OEC" || x.category === "PEC"));
    } catch {
      toast({ variant: "destructive", title: "Unable to load elective groups" });
    }
  }, [catalogId, regulation]);
  useEffect(() => { void load(); }, [load]);

  const taken = useMemo(() => new Map(groups.flatMap((g) => g.subjectIds.map((id) => [id, g.id] as const))), [groups]);
  const byId = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  // A subject can be picked if it is free or already in the group being edited.
  const pickable = subjects.filter((s) => s.category === editing?.category && (!taken.has(s.id) || taken.get(s.id) === editing?.id));

  async function save() {
    if (!editing) return;
    setBusy(true);
    try {
      const body = { id: editing.id, name: editing.name, category: editing.category, catalogId, regulation, subjectIds: [...editing.ids] };
      const res = await fetch("/api/college/open-elective-groups", {
        method: editing.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the group" }); return; }
      toast({ variant: "success", title: "Elective group saved." });
      setEditing(null);
      await load();
    } finally { setBusy(false); }
  }

  function copyCodes(g: Group) {
    const codes = g.subjectIds.map((id) => byId.get(id)?.code).filter(Boolean).join("\n");
    void navigator.clipboard.writeText(codes).then(() => toast({ variant: "success", title: "Subject codes copied. Paste them in the Assign tab." }));
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Open and Professional Electives</p>
            <p className="text-xs text-muted-foreground">
              Group subjects with the Open Elective (OEC) or Professional Elective (PEC) category. A student takes one subject of a group. Assign the group&apos;s subjects to departments in the Assign tab.
            </p>
          </div>
          <Button variant="outline" onClick={() => setEditing({ name: "", category: "OEC", ids: new Set() })} disabled={!!editing}>
            <Plus className="mr-1.5 h-4 w-4" />New Group
          </Button>
        </div>

        {groups.length === 0 && !editing && <p className="text-xs text-muted-foreground">No elective groups yet.</p>}
        {groups.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
            <div>
              <span className="font-medium">{g.name}</span>
              <span className="ml-2 text-xs">{ELECTIVE_LABELS[groupCategory(g.category)]}</span>
              <span className="ml-2 text-xs text-muted-foreground">{g.subjectIds.map((id) => byId.get(id)?.code ?? "?").join(", ")}</span>
            </div>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => copyCodes(g)}><Copy className="mr-1 h-3.5 w-3.5" />Copy Codes</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing({ id: g.id, name: g.name, category: groupCategory(g.category), ids: new Set(g.subjectIds) })} disabled={!!editing}>
                <Pencil className="mr-1 h-3.5 w-3.5" />Edit
              </Button>
            </div>
          </div>
        ))}

        {editing && (
          <div className="space-y-2 rounded-md border p-3">
            <div className="flex gap-2">
              <Input placeholder="Group Name (for example OE-I or PE-I)" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              <select
                className="h-9 rounded-md border bg-background px-2 text-sm" value={editing.category} disabled={!!editing.id}
                onChange={(e) => setEditing({ ...editing, category: e.target.value as ElectiveCategory, ids: new Set() })}
              >
                <option value="OEC">{ELECTIVE_LABELS.OEC}</option>
                <option value="PEC">{ELECTIVE_LABELS.PEC}</option>
              </select>
            </div>
            {pickable.length === 0 && <p className="text-xs text-muted-foreground">No free subjects of this category. Add subjects with the Open or Professional Elective category first.</p>}
            <div className="grid gap-1 sm:grid-cols-2">
              {pickable.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={editing.ids.has(s.id)}
                    onCheckedChange={(on) => {
                      const ids = new Set(editing.ids);
                      if (on) ids.add(s.id); else ids.delete(s.id);
                      setEditing({ ...editing, ids });
                    }}
                  />
                  {s.code} · {s.name}
                </label>
              ))}
            </div>
            <div className="flex gap-2">
              <Button onClick={save} disabled={busy}>Save Group</Button>
              <Button variant="ghost" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
