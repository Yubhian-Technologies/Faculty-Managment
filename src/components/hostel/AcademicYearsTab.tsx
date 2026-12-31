"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Plus, Trash2, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelAcademicYearEntry } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

const STUDY_YEARS = [
  { value: "0", label: "All Years" },
  { value: "1", label: "1st Year" },
  { value: "2", label: "2nd Year" },
  { value: "3", label: "3rd Year" },
  { value: "4", label: "4th Year" },
] as const;

export function yearLabel(studyYear: number): string {
  const match = STUDY_YEARS.find((y) => Number(y.value) === studyYear);
  return match ? match.label : `Year ${studyYear}`;
}

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

export function AcademicYearsTab({
  mode,
  colleges,
  blocks,
}: {
  mode: HostelMode;
  colleges: { id: string; name: string }[];
  blocks: BlockSummary[];
}) {
  const qc = useQueryClient();
  const canEdit = mode === "admin";
  const [yearFilter, setYearFilter] = useState("ALL");
  const [collegeFilter, setCollegeFilter] = useState("ALL");
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<HostelAcademicYearEntry | undefined>(undefined);

  const q = useQuery({
    queryKey: ["hostel", "academic-years"],
    refetchOnMount: "always",
    queryFn: () => api<{ entries: HostelAcademicYearEntry[] }>("/api/hostel/academic-years"),
  });

  const entries = useMemo(() => q.data?.entries ?? [], [q.data]);
  const academicYears = useMemo(
    () => Array.from(new Set(entries.map((e) => e.academicYear))).sort().reverse(),
    [entries],
  );

  const filtered = useMemo(
    () =>
      entries.filter((e) => {
        if (yearFilter !== "ALL" && e.academicYear !== yearFilter) return false;
        if (collegeFilter !== "ALL" && e.collegeId !== collegeFilter) return false;
        if (blockFilter !== "ALL" && e.blockIds?.length && !e.blockIds.includes(blockFilter)) return false;
        return true;
      }),
    [entries, yearFilter, collegeFilter, blockFilter],
  );

  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel", "academic-years"] }); };

  async function remove(entry: HostelAcademicYearEntry) {
    try {
      await api(`/api/hostel/academic-years/${entry.id}`, "DELETE");
      toast({ title: "Academic year entry removed." });
      reload();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="ay-filter-year" className="text-xs text-muted-foreground">Academic Year</Label>
            <Select value={yearFilter} onValueChange={setYearFilter}>
              <SelectTrigger id="ay-filter-year" className="h-9 w-full sm:w-44 bg-background">
                <SelectValue placeholder="All Years" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Academic Years</SelectItem>
                {academicYears.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ay-filter-college" className="text-xs text-muted-foreground">College</Label>
            <Select value={collegeFilter} onValueChange={setCollegeFilter}>
              <SelectTrigger id="ay-filter-college" className="h-9 w-full sm:w-52 bg-background">
                <SelectValue placeholder="All Colleges" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Colleges</SelectItem>
                {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ay-filter-hostel" className="text-xs text-muted-foreground">Hostel</Label>
            <Select value={blockFilter} onValueChange={setBlockFilter}>
              <SelectTrigger id="ay-filter-hostel" className="h-9 w-full sm:w-48 bg-background">
                <SelectValue placeholder="All Hostels" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Hostels</SelectItem>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!canEdit && <Badge variant="outline" className="h-9 px-3">View Only (Set by Administration)</Badge>}
        </div>

        {canEdit && (
          <Button onClick={() => { setEditing(undefined); setDialogOpen(true); }} disabled={!colleges.length}>
            <Plus className="h-4 w-4 mr-1.5" />
            Set Hostel Dates
          </Button>
        )}
      </div>

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load academic year dates."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      <div className="rounded-xl border bg-card p-4 space-y-3">
        <p className="font-semibold">Hostel Opening &amp; Closing Dates ({filtered.length})</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left bg-muted/40">
                <th className="p-2">Academic Year</th>
                <th className="p-2">College</th>
                <th className="p-2">Hostel(s)</th>
                <th className="p-2">Study Year</th>
                <th className="p-2">Hostel Open Date</th>
                <th className="p-2">Hostel Closing Date</th>
                <th className="p-2">Notes</th>
                {canEdit && <th className="p-2 text-right">Action</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-b last:border-0">
                  <td className="p-2 font-medium whitespace-nowrap">{e.academicYear}</td>
                  <td className="p-2">{e.collegeName}</td>
                  <td className="p-2">
                    {e.blockNames && e.blockNames.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {e.blockNames.map((name) => (
                          <Badge key={name} variant="secondary">{name}</Badge>
                        ))}
                      </div>
                    ) : (
                      <Badge variant="outline">All Hostels</Badge>
                    )}
                  </td>
                  <td className="p-2"><Badge variant="outline">{yearLabel(e.studyYear)}</Badge></td>
                  <td className="p-2 whitespace-nowrap">{fmtDate(e.openDate)}</td>
                  <td className="p-2 whitespace-nowrap">{fmtDate(e.closingDate)}</td>
                  <td className="p-2 text-xs text-muted-foreground">{e.note || "—"}</td>
                  {canEdit && (
                    <td className="p-2 text-right whitespace-nowrap space-x-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => { setEditing(e); setDialogOpen(true); }}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-destructive hover:text-destructive"
                        onClick={() => remove(e)}
                        aria-label="Delete academic year entry"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
              {!filtered.length && !q.isError && (
                <tr>
                  <td className="p-4 text-muted-foreground" colSpan={canEdit ? 8 : 7}>
                    {q.isLoading ? "Loading..." : "No hostel academic year dates configured yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {dialogOpen && canEdit && (
        <AcademicYearFormDialog
          colleges={colleges}
          blocks={blocks}
          edit={editing}
          onClose={() => { setDialogOpen(false); setEditing(undefined); }}
          onSaved={() => { setDialogOpen(false); setEditing(undefined); reload(); }}
        />
      )}
    </div>
  );
}

function AcademicYearFormDialog({
  colleges, blocks, edit, onClose, onSaved,
}: {
  colleges: { id: string; name: string }[];
  blocks: BlockSummary[];
  edit?: HostelAcademicYearEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const curYear = new Date().getFullYear();
  const defaultAy = `${curYear}-${String(curYear + 1).slice(-2)}`;
  const [academicYear, setAcademicYear] = useState(edit?.academicYear ?? defaultAy);
  const [collegeId, setCollegeId] = useState(edit?.collegeId ?? colleges[0]?.id ?? "");
  const initialStudyYear = edit && edit.studyYear >= 0 && edit.studyYear <= 4 ? String(edit.studyYear) : "0";
  const [studyYear, setStudyYear] = useState(initialStudyYear);
  const [blockIds, setBlockIds] = useState<string[]>(() => {
    if (edit?.blockIds?.length) return edit.blockIds;
    return blocks.map((b) => b.id);
  });
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [genderFilter, setGenderFilter] = useState<"ALL" | "BOYS" | "GIRLS">("ALL");
  const [openDate, setOpenDate] = useState(edit?.openDate ?? "");
  const [closingDate, setClosingDate] = useState(edit?.closingDate ?? "");
  const [note, setNote] = useState(edit?.note ?? "");
  const [busy, setBusy] = useState(false);

  const visibleBlocks = useMemo(
    () => blocks.filter((b) => genderFilter === "ALL" || b.gender === genderFilter),
    [blocks, genderFilter],
  );

  const isAllBlocksSelected = blocks.length > 0 && blocks.every((b) => blockIds.includes(b.id));

  const toggleBlock = (id: string, checked: boolean) => {
    setBlockIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((b) => b !== id)));
  };

  const blockTriggerLabel = blocks.length === 0
    ? "All Hostels"
    : isAllBlocksSelected
      ? "All Hostels"
      : blockIds.length === 0
        ? "Select hostel(s)..."
        : blockIds.length === 1
          ? (() => {
              const b = blocks.find((x) => x.id === blockIds[0]);
              return b ? `${b.name} (${b.gender === "BOYS" ? "Boys" : "Girls"})` : "1 hostel selected";
            })()
          : `${blockIds.length} hostels selected`;

  async function submit() {
    if (blocks.length > 0 && blockIds.length === 0) {
      toast({ title: "Select at least one hostel or choose Select All.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await api("/api/hostel/academic-years", "POST", {
        ...(edit?.id ? { id: edit.id } : {}),
        academicYear,
        collegeId,
        studyYear: Number(studyYear),
        blockIds: isAllBlocksSelected ? [] : blockIds,
        openDate,
        closingDate,
        note,
      });
      toast({ title: "Hostel academic year dates saved." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md overflow-visible">
        <DialogHeader>
          <DialogTitle>{edit ? "Update Hostel Academic Dates" : "Set Hostel Academic Dates"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Academic Year *</Label>
              <Input value={academicYear} onChange={(e) => setAcademicYear(e.target.value)} placeholder="e.g. 2026-27" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Student Study Year *</Label>
              <Select value={studyYear} onValueChange={setStudyYear}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STUDY_YEARS.map((y) => (
                    <SelectItem key={y.value} value={y.value}>{y.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">College *</Label>
            <Select value={collegeId} onValueChange={setCollegeId}>
              <SelectTrigger className="bg-background"><SelectValue placeholder="Select college" /></SelectTrigger>
              <SelectContent>
                {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          {blocks.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs">Hostel(s) *</Label>
              <Popover open={blocksOpen} onOpenChange={setBlocksOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={blocksOpen}
                    className="w-full justify-between font-normal bg-background"
                  >
                    <span className="truncate">{blockTriggerLabel}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  portal={false}
                  align="start"
                  className="w-[var(--radix-popover-trigger-width)] p-2 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                    <div className="flex items-center gap-1">
                      {(["ALL", "BOYS", "GIRLS"] as const).map((g) => (
                        <Button
                          key={g}
                          type="button"
                          size="sm"
                          variant={genderFilter === g ? "default" : "outline"}
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setGenderFilter(g)}
                        >
                          {g === "ALL" ? "All" : g === "BOYS" ? "Boys" : "Girls"}
                        </Button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setBlockIds((prev) => Array.from(new Set([...prev, ...visibleBlocks.map((b) => b.id)])));
                        }}
                        className="font-medium text-primary hover:underline"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBlockIds([]);
                        }}
                        className="text-muted-foreground hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
                    {visibleBlocks.map((b) => {
                      const checked = blockIds.includes(b.id);
                      return (
                        <label key={b.id} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent cursor-pointer">
                          <div className="flex items-center gap-2.5">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(c) => toggleBlock(b.id, Boolean(c))}
                            />
                            <span>{b.name}</span>
                          </div>
                          <Badge variant="outline" className="text-[11px]">
                            {b.gender === "BOYS" ? "Boys" : "Girls"}
                          </Badge>
                        </label>
                      );
                    })}
                    {visibleBlocks.length === 0 && (
                      <p className="p-2 text-xs text-muted-foreground">No hostel blocks match that filter.</p>
                    )}
                  </div>
                </PopoverContent>
              </Popover>

              {!isAllBlocksSelected && blockIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {blockIds.map((id) => {
                    const b = blocks.find((x) => x.id === id);
                    if (!b) return null;
                    return (
                      <Badge key={id} variant="secondary" className="gap-1 pr-1">
                        <span>{b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})</span>
                        <button
                          type="button"
                          onClick={() => toggleBlock(id, false)}
                          className="rounded-full p-0.5 hover:bg-background"
                          aria-label={`Remove ${b.name}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Hostel Open Date *</Label>
              <Input type="date" value={openDate} max={closingDate || undefined} onChange={(e) => setOpenDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Hostel Closing Date *</Label>
              <Input type="date" value={closingDate} min={openDate || undefined} onChange={(e) => setClosingDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Notes (optional)</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Reporting from 9:00 AM" />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Saving..." : "Save Dates"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
