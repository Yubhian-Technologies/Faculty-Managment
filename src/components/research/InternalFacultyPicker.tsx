"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

// Internal faculty are picked, not typed: Department first (only this
// college's departments), then a searchable list of that department's
// faculty. The Employee ID is still what gets stored (`facultyId`), so the
// server keeps resolving internal people exactly as before.
//
// Former faculty (resigned / retired) are left out unless `allowFormer` is set,
// and then only when "Include former faculty" is ticked - or when the person
// already picked is one, so reopening a record never loses its author. They are
// still this college's own people: the server fills their affiliation from the
// college's record, exactly as for serving faculty.

interface FacultyOption { employeeId: string; name: string; department: string; former?: boolean }

// One fetch per page load, shared by every row of every picker.
let cache: Promise<FacultyOption[]> | null = null;
function loadFaculty(): Promise<FacultyOption[]> {
  if (!cache) {
    cache = fetch("/api/college/faculty-lookup?list=1")
      .then((r) => (r.ok ? r.json() : { faculty: [] }) as Promise<{ faculty?: FacultyOption[] }>)
      .then((d) => d.faculty ?? [])
      .catch(() => { cache = null; return []; });
  }
  return cache;
}

// Name matching for the suggestion: "Dr. K. Hima Bindu" ~ "KOLLI HIMA BINDU". Lower-case words without titles / dots;
// a one-letter word matches a word that starts with it. DOI names come in many orders ("Bonthu S", "Sridevi B"), so a
// person is suggested when at least one full word (3+ letters) matches; the more words match, the higher they rank.
const TITLES = new Set(["dr", "mr", "mrs", "ms", "miss", "prof", "professor", "sri", "smt", "shri"]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w && !TITLES.has(w));
export function suggestFaculty(hint: string, people: FacultyOption[]): FacultyOption[] {
  const h = words(hint);
  if (!h.some((w) => w.length >= 3)) return [];
  return people
    .map((p) => {
      const c = words(p.name);
      const hits = h.filter((w) => c.some((x) => (w.length === 1 ? x.startsWith(w) : x === w)));
      return { p, hits: hits.length, full: hits.some((w) => w.length >= 3) };
    })
    .filter((r) => r.full)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 5)
    .map((r) => r.p);
}

// Faculty whose name is the same words as this one, in any order ("Bonthu Sridevi" = "Dr.SRIDEVI BONTHU"). Stricter
// than suggestFaculty on purpose: it is shown unasked beside an External author, so a shared surname is not enough.
export function sameNameFaculty(name: string, people: FacultyOption[]): FacultyOption[] {
  const key = (s: string) => words(s).sort().join(" ");
  const wanted = key(name);
  return words(name).length < 2 ? [] : people.filter((p) => key(p.name) === wanted);
}

/**
 * Shown under an External author (the default for every author a DOI fills in) whose name is a faculty member's of this
 * college: only an Internal author is linked, so left as External the paper never reaches that person's publications.
 */
export function ExternalNameMatch({ name, onPick }: { name: string; onPick: (p: { facultyId: string; name: string }) => void }) {
  const [all, setAll] = useState<FacultyOption[]>([]);
  useEffect(() => { void loadFaculty().then(setAll); }, []);
  const matches = useMemo(() => sameNameFaculty(name, all), [name, all]);
  if (matches.length === 0) return null;
  return (
    <div className="col-span-full space-y-1.5 rounded-md border border-dashed p-2 text-xs">
      <p className="text-muted-foreground">
        A faculty member of this college has this name. If it is the same person, select them as Internal Author so this
        appears in their publications.
      </p>
      <div className="flex flex-wrap gap-2">
        {matches.map((f) => (
          <Button
            key={f.employeeId} type="button" size="sm" variant="outline" className="h-auto py-1 text-xs"
            onClick={() => onPick({ facultyId: f.employeeId, name: f.name })}
          >
            {f.name} ({f.employeeId}) · {f.department}{f.former ? " · Former" : ""}
          </Button>
        ))}
      </div>
    </div>
  );
}

export function InternalFacultyPicker({
  facultyId, label, required, allowFormer, hint, onPick,
}: {
  facultyId: string;
  label: React.ReactNode;
  required?: boolean;
  /** Offer the "Include former faculty" choice (publications, patents, projects). */
  allowFormer?: boolean;
  /** A name already typed / fetched for this person (e.g. from the DOI); matching faculty are suggested. */
  hint?: string;
  onPick: (p: { facultyId: string; name: string; department?: string }) => void;
}) {
  const [all, setAll] = useState<FacultyOption[] | null>(null);
  const [dept, setDept] = useState("");
  const [open, setOpen] = useState(false);
  const [showFormer, setShowFormer] = useState(false);

  useEffect(() => { void loadFaculty().then(setAll); }, []);

  const selected = all?.find((f) => f.employeeId === facultyId);
  // A former person already picked keeps the box ticked (and listed) so they can't vanish from under the form.
  const formerShown = !!allowFormer && (showFormer || !!selected?.former);
  const visible = useMemo(() => (all ?? []).filter((f) => !f.former || formerShown), [all, formerShown]);
  const activeDept = dept || selected?.department || "";
  const departments = useMemo(() => [...new Set(visible.map((f) => f.department))].sort(), [visible]);
  const people = useMemo(() => visible.filter((f) => f.department === activeDept), [visible, activeDept]);

  // Suggestions look in every department (former people only when that box is ticked).
  const suggestions = useMemo(() => (!selected && hint ? suggestFaculty(hint, visible) : []), [selected, hint, visible]);
  const formerMatch = useMemo(
    () => (allowFormer && !formerShown && !selected && hint ? suggestFaculty(hint, (all ?? []).filter((f) => f.former)).length > 0 : false),
    [allowFormer, formerShown, selected, hint, all],
  );

  return (
    <div className="col-span-full space-y-2">
      {!selected && hint && (
        <p className="text-xs text-muted-foreground">Name from the paper: <span className="font-medium text-foreground">{hint}</span></p>
      )}
      {!selected && hint && suggestions.length === 0 && !formerMatch && (
        <p className="text-xs text-muted-foreground">No faculty of this college match that name. Pick the person below, or change Nature of Author back to External.</p>
      )}
      {suggestions.length > 0 && (
        <div className="rounded-md border border-dashed p-2 text-xs space-y-1.5">
          <p className="text-muted-foreground">Possible matches - select one:</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((f) => (
              <Button
                key={f.employeeId} type="button" size="sm" variant="outline" className="h-auto py-1 text-xs"
                onClick={() => { setDept(f.department); onPick({ facultyId: f.employeeId, name: f.name, department: f.department }); }}
              >
                {f.name} ({f.employeeId}) · {f.department}{f.former ? " · Former" : ""}
              </Button>
            ))}
          </div>
        </div>
      )}
      {formerMatch && suggestions.length === 0 && (
        <p className="text-xs text-muted-foreground">A former faculty member matches &quot;{hint}&quot;. Tick &quot;Include former faculty&quot; to select them.</p>
      )}
      {allowFormer && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer w-fit">
          <Checkbox
            checked={formerShown}
            disabled={!!selected?.former}
            onCheckedChange={(v) => setShowFormer(v === true)}
          />
          Include former faculty (resigned / retired)
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Department{required ? <span className="text-destructive"> *</span> : null}</Label>
          <Select value={activeDept} onValueChange={(v) => { setDept(v); setOpen(true); if (v !== selected?.department) onPick({ facultyId: "", name: "" }); }}>
            <SelectTrigger><SelectValue placeholder={all ? "Select department" : "Loading…"} /></SelectTrigger>
            <SelectContent>
              {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">{label}</Label>
          <Button
            type="button" variant="outline" disabled={!activeDept} onClick={() => setOpen((o) => !o)}
            className="w-full justify-between font-normal"
          >
            <span className={`truncate ${selected ? "" : "text-muted-foreground"}`}>
              {selected ? `${selected.name} (${selected.employeeId})${selected.former ? " - Former" : ""}` : activeDept ? "Search faculty…" : "Select a department first"}
            </span>
            <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" />
          </Button>
        </div>
      </div>
      {/* Inline, in the page flow: it grows with the form instead of floating over it. */}
      {open && activeDept && (
        <Command className="h-auto rounded-md border">
          <CommandInput placeholder={`Search faculty in ${activeDept} by name or ID…`} autoFocus />
          <CommandList className="max-h-72">
            <CommandEmpty>No faculty found in {activeDept}.</CommandEmpty>
            {people.map((f) => (
              <CommandItem
                key={f.employeeId}
                value={`${f.name} ${f.employeeId}`}
                onSelect={() => { onPick({ facultyId: f.employeeId, name: f.name, department: f.department }); setOpen(false); }}
                className="py-2"
              >
                <Check className={`h-4 w-4 mr-2 shrink-0 ${f.employeeId === facultyId ? "opacity-100" : "opacity-0"}`} />
                <span className="flex-1 break-words">
                  {f.name}
                  {f.former && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Former</span>}
                </span>
                <span className="ml-3 shrink-0 text-xs text-muted-foreground">{f.employeeId}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      )}
    </div>
  );
}
