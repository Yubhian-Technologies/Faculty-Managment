"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { Pencil } from "lucide-react";
import type { Subject } from "@/types";
import { ELECTIVE_LABELS, groupCategory, electiveKindOf, groupTermLabel, hasGroupTerm, type ElectiveCategory } from "@/lib/openElectives/groupRules";
import { semLabel } from "@/lib/academic/format";

export interface ElectiveGroup { id: string; name: string; catalogId: string; regulation: string; category?: ElectiveCategory; year?: number; semester?: number; subjectIds: string[] }
interface Editing { id: string; name: string; category: ElectiveCategory; ids: Set<string> }

// Curriculum > Assign > the elective groups of the picked year. The groups are made where the subjects are
// assigned (tick the elective subjects of a semester, "Group as Elective"); this card lists them and lets the
// Dean rename one or change which subjects it holds. A student takes one subject of a group.
export function OpenElectiveGroupsCard({
  catalogId, regulation, year, semesterName, onChanged,
}: {
  catalogId: string;
  regulation: string;
  year: number;
  semesterName: (semester: number) => string;
  onChanged?: () => void;
}) {
  const [groups, setGroups] = useState<ElectiveGroup[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [g, s] = await Promise.all([
        fetch("/api/college/open-elective-groups").then((r) => r.json()),
        fetch(`/api/college/subjects?${new URLSearchParams({ catalogId, regulation })}`).then((r) => r.json()),
      ]);
      setGroups(((g.groups ?? []) as ElectiveGroup[]).filter((x) => x.catalogId === catalogId && x.regulation === regulation));
      setSubjects(((s.subjects ?? []) as Subject[]).filter((x) => electiveKindOf(x.category) !== null));
    } catch {
      toast({ variant: "destructive", title: "Unable to load elective groups." });
    }
  }, [catalogId, regulation]);
  useEffect(() => { void load(); }, [load]);

  // This year's groups, plus older groups saved before groups had a year (they match every year).
  const yearGroups = useMemo(() => groups.filter((g) => !hasGroupTerm(g) || g.year === year), [groups, year]);
  const taken = useMemo(() => new Map(groups.flatMap((g) => g.subjectIds.map((id) => [id, g.id] as const))), [groups]);
  const byId = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  // A subject can be picked if it is free or already in the group being edited.
  const pickable = subjects.filter((s) => electiveKindOf(s.category) === editing?.category && (!taken.has(s.id) || taken.get(s.id) === editing?.id));

  async function save() {
    if (!editing) return;
    setBusy(true);
    try {
      // A group keeps its own year and semester; only the name and the subjects change here.
      const body = { id: editing.id, name: editing.name, subjectIds: [...editing.ids] };
      const res = await fetch("/api/college/open-elective-groups", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) { toast({ variant: "destructive", title: j.error ?? "Unable to save the group." }); return; }
      toast({ variant: "success", title: "Elective group saved." });
      setEditing(null);
      await load();
      onChanged?.();
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div>
          <p className="text-sm font-medium">Elective Groups of Year {year}</p>
          <p className="text-xs text-muted-foreground">
            A student takes one subject of a group. Assign the elective subjects to a semester, tick them in the list below and choose Group as Elective to wrap them together.
          </p>
        </div>

        {yearGroups.length === 0 && <p className="text-xs text-muted-foreground">No elective groups for this year yet.</p>}
        {yearGroups.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
            <div>
              <span className="font-medium">{g.name}</span>
              <span className="ml-2 text-xs">{ELECTIVE_LABELS[groupCategory(g.category)]}</span>
              <span className="ml-2 text-xs">{hasGroupTerm(g) ? `${semesterName(g.semester!)} (Sem ${semLabel(g.semester, g.year)})` : groupTermLabel(g)}</span>
              <span className="ml-2 text-xs text-muted-foreground">{g.subjectIds.map((id) => byId.get(id)?.code ?? "?").join(", ")}</span>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setEditing({ id: g.id, name: g.name, category: groupCategory(g.category), ids: new Set(g.subjectIds) })} disabled={!!editing}>
              <Pencil className="mr-1 h-3.5 w-3.5" />Edit
            </Button>
          </div>
        ))}

        {editing && (
          <div className="space-y-2 rounded-md border p-3">
            <Input placeholder="Group Name (for example OE-I or PE-I)" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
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
