"use client";

import { useMemo, useState } from "react";
import { Check, Search, Users, UserRoundCog, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MeetingPerson } from "@/types/meeting";

// Who attends a meeting the Principal / VP call: everyone of the college, split into HODs and Faculty (two buttons),
// with a search box and a department filter. Ticks in one group stay when switching to the other; the strip on top
// shows everyone chosen so far.

type Group = "HOD" | "FACULTY";
const ALL = "__all";
const initials = (name: string) => name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

export function PeoplePicker({ people, selected, onChange, exclude }: {
  people: MeetingPerson[];
  selected: string[];
  onChange: (uids: string[]) => void;
  /** Not offered (the coordinator, listed apart). */
  exclude?: string;
}) {
  const [group, setGroup] = useState<Group>("HOD");
  const [search, setSearch] = useState("");
  const [dept, setDept] = useState(ALL);

  const pool = useMemo(() => people.filter((p) => p.uid !== exclude), [people, exclude]);
  const inGroup = (g: Group) => pool.filter((p) => (g === "HOD" ? !!p.hod : !p.hod));
  const chosen = new Set(selected);
  const departments = useMemo(
    () => [...new Set(inGroup(group).map((p) => p.department || "Other"))].sort(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, group],
  );
  const q = search.trim().toLowerCase();
  const shown = inGroup(group).filter((p) =>
    (dept === ALL || (p.department || "Other") === dept) &&
    (!q || p.name.toLowerCase().includes(q) || (p.department ?? "").toLowerCase().includes(q)));
  const allShownChosen = shown.length > 0 && shown.every((p) => chosen.has(p.uid));
  const count = (g: Group) => inGroup(g).filter((p) => chosen.has(p.uid)).length;
  const toggle = (uid: string) => onChange(chosen.has(uid) ? selected.filter((u) => u !== uid) : [...selected, uid]);
  const picked = pool.filter((p) => chosen.has(p.uid));

  const groupButton = (g: Group, label: string, icon: React.ReactNode) => {
    const on = group === g;
    return (
      <button key={g} type="button" aria-pressed={on} onClick={() => { setGroup(g); setDept(ALL); }}
        className={`flex flex-1 items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors sm:flex-none sm:min-w-44 ${on ? "border-primary bg-primary/10" : "bg-background hover:bg-muted"}`}>
        <span className="flex items-center gap-2">
          <span className={`flex h-8 w-8 items-center justify-center rounded-md ${on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{icon}</span>
          <span>
            <span className={`block text-sm font-semibold ${on ? "text-primary" : ""}`}>{label}</span>
            <span className="block text-xs text-muted-foreground">{inGroup(g).length} in the college</span>
          </span>
        </span>
        {count(g) > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground tabular-nums">{count(g)}</span>}
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {groupButton("HOD", "HODs", <UserRoundCog className="h-4 w-4" />)}
        {groupButton("FACULTY", "Faculty", <Users className="h-4 w-4" />)}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted p-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="bg-background pl-8" placeholder={group === "HOD" ? "Search HODs by name or department" : "Search faculty by name or department"} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="w-full sm:w-60">
          <Select value={dept} onValueChange={setDept}>
            <SelectTrigger className="bg-background" aria-label="Department"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All Departments</SelectItem>
              {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <Button type="button" size="sm" variant="outline" className="bg-background" disabled={shown.length === 0}
          onClick={() => onChange(allShownChosen ? selected.filter((u) => !shown.some((p) => p.uid === u)) : [...new Set([...selected, ...shown.map((p) => p.uid)])])}>
          <Check className="mr-1 h-4 w-4" />{allShownChosen ? "Clear Shown" : `Select All Shown (${shown.length})`}
        </Button>
      </div>

      <ul className="grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {shown.map((p) => {
          const on = chosen.has(p.uid);
          return (
            <li key={p.uid}>
              <label className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 transition-colors ${on ? "border-primary/40 bg-primary/5" : "bg-card hover:bg-muted"}`}>
                <Checkbox checked={on} onCheckedChange={() => toggle(p.uid)} aria-label={`Invite ${p.name}`} />
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">{initials(p.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={p.name}>{p.name}</span>
                  <span className="block truncate text-xs text-muted-foreground" title={p.department}>{p.department || "No department"}</span>
                </span>
                {p.hod && <span className="shrink-0 rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-xs text-primary">HOD</span>}
              </label>
            </li>
          );
        })}
        {shown.length === 0 && <li className="col-span-full py-6 text-center text-sm text-muted-foreground">No one matches. Change the search or the department.</li>}
      </ul>

      <div className="rounded-lg border p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">Selected ({picked.length})</p>
          <p className="text-xs text-muted-foreground">{count("HOD")} HOD{count("HOD") === 1 ? "" : "s"} · {count("FACULTY")} faculty</p>
        </div>
        {picked.length === 0 ? <p className="text-xs text-muted-foreground">No one yet. Tick people above.</p> : (
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {picked.map((p) => (
              <span key={p.uid} className={`inline-flex items-center gap-1 rounded-full border py-0.5 pl-2.5 pr-1 text-xs ${p.hod ? "border-primary/20 bg-primary/10 text-primary" : "bg-muted"}`}>
                {p.name}
                <button type="button" aria-label={`Remove ${p.name}`} onClick={() => toggle(p.uid)} className="rounded-full p-0.5 hover:bg-background"><X className="h-3 w-3" /></button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
