"use client";

import { Fragment, useEffect, useState } from "react";
import {
  CheckCheck, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardList, Contact, GraduationCap, Landmark, Lock,
  MapPin, Save, School, ShieldCheck, Square, User, Users, type LucideIcon,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { cn, formatDateTime } from "@/lib/utils";
import { DATA_FIELDS, DATA_GROUPS, VISIBILITY_COLUMNS, type DataField, type HiddenByColumn, type VisibilityColumn } from "@/lib/students/visibility";

interface State { canEdit: boolean; saved: boolean; hidden: HiddenByColumn; defaults: HiddenByColumn; updatedByName: string; updatedAtMs: number | null }

const GROUP_ICONS: Record<string, LucideIcon> = {
  academic: GraduationCap, personal: User, contact: Contact, address: MapPin,
  family: Users, identity: Landmark, education: School, additional: ClipboardList,
};

/** A larger, softer tick than the shared default, with a dash for "some of them". */
const TICK = cn(
  "h-5 w-5 rounded-md border-2 border-muted-foreground/40 bg-background transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5",
  "data-[state=checked]:border-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground",
  "[&[data-state=indeterminate]_svg]:hidden [&[data-state=indeterminate]>span]:mx-auto [&[data-state=indeterminate]>span]:h-0.5 [&[data-state=indeterminate]>span]:w-2.5 [&[data-state=indeterminate]>span]:rounded-full [&[data-state=indeterminate]>span]:bg-primary-foreground",
);
/** The whole round area around a tick is clickable. */
const TICK_AREA = "mx-auto flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-primary/10 has-[:disabled]:cursor-not-allowed";

/** Principal settings: which student details each role sees. A tick = that role sees it. */
export function StudentDataVisibilityCard() {
  const [state, setState] = useState<State | null>(null);
  const [draft, setDraft] = useState<HiddenByColumn | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<string[]>([]); // every section starts closed

  useEffect(() => {
    fetch("/api/college/settings/student-visibility")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const d = (await r.json()) as State;
        setState(d);
        setDraft(d.hidden);
      })
      .catch(() => setError("Unable to load student data visibility. Reload the page to try again."));
  }, []);

  function toggle(column: VisibilityColumn, field: string) {
    setDraft((d) => (d ? { ...d, [column]: d[column].includes(field) ? d[column].filter((f) => f !== field) : [...d[column], field] } : d));
  }

  /** Shows or hides these fields for these roles (a section tick, a role tick, Select All / Clear All). */
  function setShown(columns: VisibilityColumn[], fields: DataField[], show: boolean) {
    const ids = fields.map((f) => f.id);
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d };
      for (const c of columns) {
        const others = d[c].filter((f) => !ids.includes(f));
        next[c] = show ? others : [...others, ...ids];
      }
      return next;
    });
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/student-visibility", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: draft }),
      });
      const d = (await res.json()) as Partial<State> & { error?: string };
      if (!res.ok || !d.hidden) throw new Error(d.error ?? "Unable to save student data visibility.");
      setState((s) => (s ? { ...s, ...d } : s));
      setDraft(d.hidden);
      toast({ variant: "success", title: "Student data visibility saved." });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Card><CardContent className="p-5 text-sm text-destructive">{error}</CardContent></Card>;
  if (!state || !draft) return null;

  const key = (h: HiddenByColumn) => VISIBILITY_COLUMNS.map((c) => [...h[c.id]].sort().join()).join("|");
  // Until the first save, saving the shown choice is itself a change.
  const changed = !state.saved || key(draft) !== key(state.hidden);
  const locked = !state.canEdit || busy;
  const allColumns = VISIBILITY_COLUMNS.map((c) => c.id);

  /** The tick over several fields for one role: all, some (a dash) or none, with its count. */
  const groupTick = (column: VisibilityColumn, fields: DataField[], label: string) => {
    const shown = fields.filter((f) => !draft[column].includes(f.id)).length;
    return (
      <div className="flex flex-col items-center">
        <label className={TICK_AREA}>
          <Checkbox
            checked={shown === fields.length ? true : shown === 0 ? false : "indeterminate"} disabled={locked}
            className={TICK} onCheckedChange={() => setShown([column], fields, shown !== fields.length)} aria-label={label}
          />
        </label>
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{shown} of {fields.length}</span>
      </div>
    );
  };
  // The role headings stay in view while the list scrolls (a sticky cell drops its row border, hence the inset line).
  const headCell = "sticky top-0 bg-muted px-2 py-3 align-bottom shadow-[inset_0_-1px_0_var(--border)]";
  const firstCell = "sticky left-0 z-10 text-left";
  const toolGroup = "flex divide-x rounded-md border bg-background";
  const toolButton = "flex-1 rounded-none first:rounded-l-md last:rounded-r-md";

  return (
    <Card>
      <CardHeader className="border-b p-4 sm:p-6">
        <div className="flex items-start gap-4">
          <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:flex">
            <ShieldCheck className="h-6 w-6" aria-hidden />
          </span>
          <div className="space-y-2">
            <CardTitle>Student Data Visibility</CardTitle>
            <CardDescription>
              Open a section and tick the student details each role can see. Principal, Vice Principal and College Office always see everything.
            </CardDescription>
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Lock className="h-4 w-4 shrink-0" aria-hidden />
              <span>Name, Regd. No, department, year, section, status and photo are always visible.</span>
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 p-4 sm:p-6">
        {!state.saved && (
          <p className="rounded-md border border-primary/20 bg-primary/10 p-3 text-sm text-primary">
            Not saved yet: every screen works as before. Saving applies the ticks below to every screen, export and the profile PDF,
            including pages that show more today (such as the HOD&apos;s student page).
          </p>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className={toolGroup}>
            <Button variant="ghost" size="sm" className={toolButton} onClick={() => setOpened(DATA_GROUPS.map((g) => g.id))} disabled={opened.length === DATA_GROUPS.length}>
              <ChevronsUpDown className="h-4 w-4" />Expand All
            </Button>
            <Button variant="ghost" size="sm" className={toolButton} onClick={() => setOpened([])} disabled={opened.length === 0}>
              <ChevronsDownUp className="h-4 w-4" />Collapse All
            </Button>
          </div>
          {state.canEdit && (
            <div className={toolGroup}>
              <Button variant="ghost" size="sm" className={toolButton} onClick={() => setShown(allColumns, DATA_FIELDS, true)} disabled={busy}>
                <CheckCheck className="h-4 w-4" />Select All
              </Button>
              <Button variant="ghost" size="sm" className={toolButton} onClick={() => setShown(allColumns, DATA_FIELDS, false)} disabled={busy}>
                <Square className="h-4 w-4" />Clear All
              </Button>
            </div>
          )}
        </div>

        <div className="max-h-[70vh] overflow-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th scope="col" className={cn(headCell, "left-0 z-30 min-w-40 px-4 text-left text-xs font-medium text-muted-foreground sm:min-w-72")}>Student Details</th>
                {VISIBILITY_COLUMNS.map((c) => (
                  <th key={c.id} scope="col" className={cn(headCell, "z-20 w-28 min-w-24 text-center")}>
                    <span className="mb-1 block whitespace-nowrap text-sm font-semibold">{c.label}</span>
                    {groupTick(c.id, DATA_FIELDS, `${c.label} can see every student detail`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DATA_GROUPS.map((g) => {
                const open = opened.includes(g.id);
                const Icon = GROUP_ICONS[g.id] ?? ClipboardList;
                return (
                  <Fragment key={g.id}>
                    <tr className="group border-b">
                      <th scope="row" className={cn(firstCell, "bg-card px-2 py-2 group-hover:bg-muted sm:px-4", open && "bg-muted")}>
                        <button
                          type="button" aria-expanded={open}
                          className="flex w-full items-center gap-2 rounded-md py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-3"
                          onClick={() => setOpened((o) => (open ? o.filter((id) => id !== g.id) : [...o, g.id]))}
                        >
                          <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
                          <span className={cn("hidden h-9 w-9 shrink-0 items-center justify-center rounded-md sm:flex", open ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary")}>
                            <Icon className="h-4 w-4" aria-hidden />
                          </span>
                          <span>
                            <span className="block font-semibold">{g.label}</span>
                            <span className="block text-xs font-normal text-muted-foreground">{g.fields.length} details</span>
                          </span>
                        </button>
                      </th>
                      {VISIBILITY_COLUMNS.map((c) => (
                        <td key={c.id} className={cn("px-2 py-2 text-center group-hover:bg-muted", open && "bg-muted")}>
                          {groupTick(c.id, g.fields, `${c.label} can see all of ${g.label}`)}
                        </td>
                      ))}
                    </tr>
                    {open && g.locked.length > 0 && (
                      <tr className="border-b">
                        <td colSpan={VISIBILITY_COLUMNS.length + 1} className="py-2 pl-4 pr-4 text-xs text-muted-foreground sm:pl-20">
                          Always visible: {g.locked.join(", ")}.
                        </td>
                      </tr>
                    )}
                    {open && g.fields.map((f) => (
                      <tr key={f.id} className="group border-b last:border-0">
                        <th scope="row" className={cn(firstCell, "bg-card py-1 pl-4 pr-4 font-normal group-hover:bg-muted sm:pl-20")}>{f.label}</th>
                        {VISIBILITY_COLUMNS.map((c) => (
                          <td key={c.id} className="px-2 py-1 text-center group-hover:bg-muted">
                            <label className={TICK_AREA}>
                              <Checkbox
                                checked={!draft[c.id].includes(f.id)} disabled={locked} className={TICK}
                                onCheckedChange={() => toggle(c.id, f.id)} aria-label={`${c.label} can see ${f.label}`}
                              />
                            </label>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>

      <div className="flex flex-col gap-3 rounded-b-xl border-t bg-muted px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="space-y-1 text-xs text-muted-foreground">
          {state.canEdit && state.saved && changed && <p className="text-sm font-medium text-foreground" role="status">You have unsaved changes.</p>}
          {!state.canEdit && <p>Set by the Principal.</p>}
          {state.updatedAtMs && <p>Last changed by {state.updatedByName || "Unknown"} on {formatDateTime(new Date(state.updatedAtMs))}.</p>}
        </div>
        {state.canEdit && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" size="lg" onClick={() => setDraft(state.defaults)} disabled={busy}>Reset to Defaults</Button>
            <Button size="lg" className="sm:min-w-36" onClick={() => void save()} loading={busy} disabled={!changed}>
              <Save className="h-4 w-4" />Save
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
