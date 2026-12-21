"use client";

import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { toast } from "@/hooks/useToast";
import { Input } from "@/components/ui/input";

interface LabFaculty {
  facultyId: string;
  facultyName: string;
  /** The batch this faculty takes in this lab, or null. */
  batch: string | null;
  /** The dates this faculty teaches the lab (inclusive), or null = throughout. */
  window: { from: string; to: string } | null;
}

interface LabRow {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  // Two states only: true = batch by batch, false = no batch (whole section together - the default for every lab).
  batchWise: boolean;
  faculty: LabFaculty[];
}

const dmy = (d: string) => { const [y, m, day] = d.split("-"); return `${day}/${m}/${y}`; };
const sameBatch = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// For each lab (PRACTICAL subject) of a section: should its attendance run batch
// by batch, using the lab batches assigned above, or with no batch (the whole
// section together)? Every lab starts as No batch; Batch-wise also lets each faculty
// of the lab take a batch. There are only these two states. The section's faculty
// incharge presses Edit on a lab, picks one, and Save writes it (Cancel throws the
// changes away). See SectionLabBatchSetting /
// lib/students/labBatchMode.ts for what it changes.
export function SectionLabBatchModes({ sectionId, onSaved }: { sectionId: string; onSaved?: () => void }) {
  const [labs, setLabs] = useState<LabRow[]>([]);
  // The batches the incharge has already created (and saved) in this section.
  const [batches, setBatches] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // The lab being edited and its unsaved changes (the saved copy stays in `labs` until Save).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LabRow | null>(null);
  const [saving, setSaving] = useState(false);
  // The faculty row opened to pick a batch - `${subjectId}::${facultyId}`.
  const [openFaculty, setOpenFaculty] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setIsLoading(true);
      try {
        const res = await fetch(`/api/college/section-lab-batch-settings?sectionId=${encodeURIComponent(sectionId)}`);
        const json = (await res.json()) as { labs?: LabRow[]; batches?: string[]; error?: string };
        if (!res.ok) throw new Error(json.error ?? "Unable to load labs");
        if (!cancelled) {
          // Two states only: anything that isn't Batch-wise is No batch.
          setLabs((json.labs ?? []).map((l) => ({ ...l, batchWise: l.batchWise === true })));
          setBatches(json.batches ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setLabs([]);
          toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to load labs" });
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [sectionId]);

  function startEdit(lab: LabRow) {
    setEditingId(lab.subjectId);
    setDraft({ ...lab, faculty: lab.faculty.map((f) => ({ ...f })) });
    setOpenFaculty(null);
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(null);
    setOpenFaculty(null);
  }

  // `next`: Batch-wise (true) or No batch (false). "No batch" also clears the faculty batches (on screen; saved with Save).
  function draftMode(next: boolean) {
    setDraft((d) => d && ({
      ...d,
      batchWise: next,
      faculty: next === true ? d.faculty : d.faculty.map((f) => ({ ...f, batch: null })),
    }));
    if (!next) setOpenFaculty(null);
  }

  // A faculty's teaching dates: both empty = throughout. Either date can be typed first.
  function draftFacultyWindow(facultyId: string, patch: { from?: string; to?: string }) {
    setDraft((d) => d && ({
      ...d,
      faculty: d.faculty.map((f) => {
        if (f.facultyId !== facultyId) return f;
        const from = patch.from ?? f.window?.from ?? "";
        const to = patch.to ?? f.window?.to ?? "";
        return { ...f, window: from || to ? { from, to } : null };
      }),
    }));
  }

  function draftFacultyBatch(facultyId: string, batch: string | null) {
    setDraft((d) => d && ({ ...d, faculty: d.faculty.map((f) => (f.facultyId === facultyId ? { ...f, batch } : f)) }));
  }

  async function save(confirmTodaySubmitted = false) {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await fetch("/api/college/section-lab-batch-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sectionId,
          subjectId: draft.subjectId,
          batchWise: draft.batchWise,
          ...(draft.batchWise === true
            ? { batchByFaculty: Object.fromEntries(draft.faculty.map((f) => [f.facultyId, f.batch])) }
            : {}),
          // Each faculty's teaching dates (empty = throughout), saved with the rest.
          windowByFaculty: Object.fromEntries(draft.faculty.map((f) => [f.facultyId, f.window])),
          ...(confirmTodaySubmitted ? { confirmTodaySubmitted: true } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      if (!res.ok) {
        if (json.code === "SUBMITTED_TODAY" && !confirmTodaySubmitted && window.confirm(json.error ?? "Attendance already submitted today. Switch anyway?")) {
          await save(true);
          return;
        }
        throw new Error(json.error ?? "Unable to save");
      }
      setLabs((prev) => prev.map((l) => (l.subjectId === draft.subjectId ? draft : l)));
      toast({ variant: "success", title: "Saved", description: draft.subjectName });
      cancelEdit();
      // Which labs can be split between faculty depends on this setting: let "Labs in the Same Period" reload.
      onSaved?.();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Labs of This Section</CardTitle>
        <CardDescription>
          Every lab is <strong>No Batch</strong> by default, where the entire section attends together. After assigning lab batches, set a lab to{" "}
          <strong>Batch-wise</strong>, where faculty assess only their assigned batch. Click <strong>Edit</strong>, select the required mode, and click <strong>Save</strong> to apply the changes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-16 animate-pulse rounded-lg bg-muted/30" />
        ) : labs.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No lab (practical) subject is assigned to this section yet.</p>
        ) : (
          <div className="divide-y rounded-md border">
            {labs.map((saved) => {
              const isEditing = editingId === saved.subjectId && draft !== null;
              const lab = isEditing ? draft : saved;
              return (
                <div key={saved.subjectId} className={`flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 ${isEditing ? "bg-primary/5" : ""}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {lab.subjectName}{lab.subjectCode ? <span className="text-muted-foreground"> ({lab.subjectCode})</span> : null}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-sm">
                    <RadioGroup
                      className="flex flex-row items-center gap-4"
                      value={lab.batchWise ? "batch" : "none"}
                      onValueChange={(v) => draftMode(v === "batch")}
                      disabled={!isEditing || saving}
                      aria-label={`${lab.subjectName} mode`}
                    >
                      <label className={`flex items-center gap-2 ${isEditing ? "cursor-pointer" : "opacity-70"}`}>
                        <RadioGroupItem value="batch" />
                        Batch-wise
                      </label>
                      <label className={`flex items-center gap-2 ${isEditing ? "cursor-pointer" : "opacity-70"}`}>
                        <RadioGroupItem value="none" />
                        No batch
                      </label>
                    </RadioGroup>
                    {isEditing ? (
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="outline" onClick={cancelEdit} disabled={saving}>Cancel</Button>
                        <Button size="sm" onClick={() => void save()} loading={saving}>Save</Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => startEdit(saved)} disabled={editingId !== null}>
                        <Pencil className="mr-1.5 h-3.5 w-3.5" />Edit
                      </Button>
                    )}
                  </div>

                  {/* Faculty of this lab: their batch (batch-wise labs) and the dates they teach it
                      (when more than one faculty share the lab). */}
                  {(lab.batchWise === true || lab.faculty.length >= 2) && (
                    <div className="basis-full space-y-2 rounded-md bg-muted/30 p-3">
                      <p className="text-xs text-muted-foreground">
                        {isEditing
                          ? `Click a faculty to ${lab.batchWise === true ? "tick their batch and " : ""}set the dates they teach this lab. Outside its own dates a faculty does not see the lab in their Teaching Load and cannot take its attendance; leave both dates empty for the whole term.${lab.batchWise === true ? " Two faculty may share a batch; one without a batch follows the timetable period's own batch." : ""}`
                          : "Each faculty's batch and teaching dates for this lab."}
                      </p>
                      {lab.faculty.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No faculty is assigned to this lab yet.</p>
                      ) : (
                        lab.faculty.map((f) => {
                          const key = `${lab.subjectId}::${f.facultyId}`;
                          const isOpen = isEditing && openFaculty === key;
                          return (
                            <div key={f.facultyId} className={`rounded-md border bg-background ${isOpen ? "border-primary" : ""}`}>
                              <button
                                type="button"
                                className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left disabled:cursor-default"
                                disabled={!isEditing}
                                onClick={() => setOpenFaculty(isOpen ? null : key)}
                                aria-expanded={isOpen}
                              >
                                <span className="text-sm font-medium">{f.facultyName || "Faculty"}</span>
                                <span className="flex flex-wrap items-center gap-2">
                                  {f.window && f.window.from && f.window.to ? (
                                    <Badge variant="outline" className="text-[10px]">
                                      {dmy(f.window.from)} to {dmy(f.window.to)}
                                    </Badge>
                                  ) : (
                                    <span className="text-xs text-muted-foreground">{isEditing ? "Set dates" : "Whole term"}</span>
                                  )}
                                  {lab.batchWise === true && (
                                    f.batch ? (
                                      <Badge variant="approved" className="text-[10px]">{f.batch}</Badge>
                                    ) : (
                                      <span className="text-xs text-muted-foreground">{isEditing ? "Assign batch" : "Period's own batch"}</span>
                                    )
                                  )}
                                </span>
                              </button>
                              {isOpen && (
                                <div className="space-y-3 border-t px-3 py-2.5">
                                  {lab.batchWise === true && (
                                    batches.length === 0 ? (
                                      <p className="text-xs text-amber-700">
                                        No batch has students yet. Create a batch above, move students into it and choose Update; it then appears here for assignment.
                                      </p>
                                    ) : (
                                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                                        <span className="text-xs text-muted-foreground">Batch</span>
                                        {batches.map((b) => (
                                          <label key={b} className="flex cursor-pointer items-center gap-2 text-sm">
                                            <Checkbox
                                              checked={!!f.batch && sameBatch(f.batch, b)}
                                              onCheckedChange={(v) => draftFacultyBatch(f.facultyId, v === true ? b : null)}
                                            />
                                            {b}
                                          </label>
                                        ))}
                                      </div>
                                    )
                                  )}
                                  <div className="flex flex-wrap items-end gap-3">
                                    <div className="space-y-1">
                                      <span className="text-xs text-muted-foreground">Teaches from</span>
                                      <Input
                                        type="date"
                                        className="block h-9 w-44 rounded-md border bg-background px-2 text-sm"
                                        value={f.window?.from ?? ""}
                                        max={f.window?.to || undefined}
                                        onChange={(e) => draftFacultyWindow(f.facultyId, { from: e.target.value })}
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <span className="text-xs text-muted-foreground">To</span>
                                      <Input
                                        type="date"
                                        className="block h-9 w-44 rounded-md border bg-background px-2 text-sm"
                                        value={f.window?.to ?? ""}
                                        min={f.window?.from || undefined}
                                        onChange={(e) => draftFacultyWindow(f.facultyId, { to: e.target.value })}
                                      />
                                    </div>
                                    {f.window && (
                                      <Button type="button" size="sm" variant="ghost" onClick={() => draftFacultyWindow(f.facultyId, { from: "", to: "" })}>
                                        Whole term
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
