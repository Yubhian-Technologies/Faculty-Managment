"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import type { Section } from "@/types";
import { semLabel } from "@/lib/academic/format";

// Semester promotion: once a semester has ended, the section's Regular students move to the next semester.
// Detained and discontinued students are listed but never promoted; backlogs do not hold anyone back. The
// timetable and subjects are not touched - they apply to the new semester by its dates. The last semester of a
// year is moved by Year Promotion. Server rules: api/college/students/semester-promotion.

const selectClass = "h-9 rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

interface Row { id: string; rollNumber: string; name: string; status: string; currentSemester: number | null; eligible: boolean; reason: string; alreadyPromoted: boolean }
interface Listing {
  section: { id: string; name: string; year: number; department: string; batch: string };
  window: { from: number; to: number; endedOn: string } | { reason: string };
  students: Row[];
  notPromoted: Row[];
}

async function getSections(): Promise<Section[]> {
  const r = await fetch("/api/college/sections", { cache: "no-store" });
  const d = await r.json() as { sections?: Section[]; error?: string };
  if (!r.ok) throw new Error(d.error ?? "Unable to load the sections.");
  return d.sections ?? [];
}
async function getListing(sectionId: string): Promise<Listing> {
  const r = await fetch(`/api/college/students/semester-promotion?sectionId=${encodeURIComponent(sectionId)}`, { cache: "no-store" });
  const d = await r.json() as Listing & { error?: string };
  if (!r.ok) throw new Error(d.error ?? "Unable to load the students.");
  return d;
}

export function SemesterPromotionPanel() {
  const qc = useQueryClient();
  const sections = useQuery({ queryKey: ["semester-promotion-sections"], queryFn: getSections });
  const [sectionId, setSectionId] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const listing = useQuery({ queryKey: ["semester-promotion", sectionId], queryFn: () => getListing(sectionId), enabled: !!sectionId });

  const ordered = useMemo(
    () => [...(sections.data ?? [])].sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name)),
    [sections.data],
  );
  const open = listing.data && "from" in listing.data.window ? listing.data.window : null;
  const eligible = useMemo(() => (listing.data?.students ?? []).filter((s) => s.eligible), [listing.data]);

  // Everyone who can be promoted starts ticked.
  useEffect(() => { setPicked(new Set(eligible.map((s) => s.id))); }, [eligible]);

  function toggle(id: string) { setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; }); }

  async function promote() {
    if (!open || picked.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/students/semester-promotion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sectionId, studentIds: Array.from(picked) }),
      });
      const d = await res.json() as { error?: string; promoted?: number; skipped?: { name: string; reason: string }[] };
      if (!res.ok) throw new Error(d.error ?? "Unable to promote the students.");
      const skipped = d.skipped ?? [];
      toast({
        title: `${d.promoted ?? 0} student${d.promoted === 1 ? "" : "s"} promoted to Semester ${semLabel(open.to, listing.data?.section.year)}.`,
        description: skipped.length ? `${skipped.length} not promoted: ${skipped[0].name ? `${skipped[0].name} - ` : ""}${skipped[0].reason}` : undefined,
        variant: skipped.length ? "destructive" : "success",
      });
      await qc.invalidateQueries({ queryKey: ["semester-promotion", sectionId] });
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to promote the students.", description: (e as Error).message });
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="sem-promo-section" className="text-sm font-medium">Section</label>
            <select id="sem-promo-section" className={selectClass} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              <option value="">Select a section</option>
              {ordered.map((s) => <option key={s.id} value={s.id}>{s.department} - Year {s.year} - Section {s.name}{s.batch ? ` (${s.batch})` : ""}</option>)}
            </select>
          </div>
          <p className="text-sm text-muted-foreground">
            After a semester ends, promote the students who completed it. Detained and discontinued students are never promoted: a detained student repeats the semester they missed with the junior batch.
            The timetable and subjects are not changed here; they apply to the new semester from its start date.
          </p>
        </CardContent>
      </Card>

      {sectionId && listing.isLoading && <p className="text-sm text-muted-foreground">Loading the students...</p>}
      {listing.error && <p className="text-sm text-destructive">{(listing.error as Error).message}</p>}

      {listing.data && !open && (
        <Card><CardContent className="p-4 text-sm">{"reason" in listing.data.window ? listing.data.window.reason : ""}</CardContent></Card>
      )}

      {listing.data && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Users className="h-4 w-4" />
                {listing.data.section.department} - Year {listing.data.section.year} - Section {listing.data.section.name}
                {open && <span className="flex items-center gap-1 text-muted-foreground">Semester {semLabel(open.from, listing.data.section.year)} <ArrowRight className="h-3.5 w-3.5" /> Semester {semLabel(open.to, listing.data.section.year)} (Semester {semLabel(open.from, listing.data.section.year)} ended {dmy(open.endedOn)})</span>}
              </div>
              {open && <Button onClick={() => void promote()} loading={busy} disabled={picked.size === 0}>Promote {picked.size} to Semester {semLabel(open.to, listing.data.section.year)}</Button>}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th className="w-10 px-3 py-2" />
                    <th className="px-3 py-2 font-medium">Regd. No</th>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Semester</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {[...listing.data.students, ...listing.data.notPromoted].map((s) => (
                    <tr key={s.id} className={s.eligible ? undefined : "text-muted-foreground"}>
                      <td className="px-3 py-2"><input type="checkbox" aria-label={`Select ${s.name}`} disabled={!s.eligible} checked={picked.has(s.id)} onChange={() => toggle(s.id)} /></td>
                      <td className="px-3 py-2 tabular-nums">{s.rollNumber || "-"}</td>
                      <td className="px-3 py-2 font-medium">{s.name}</td>
                      <td className="px-3 py-2">{s.currentSemester ? `Semester ${semLabel(s.currentSemester, listing.data.section.year)}` : "-"}</td>
                      <td className="px-3 py-2">
                        {s.eligible ? <Badge variant="outline">Ready to promote</Badge> : <Badge variant="secondary">{s.reason || s.status}</Badge>}
                      </td>
                    </tr>
                  ))}
                  {listing.data.students.length + listing.data.notPromoted.length === 0 && (
                    <tr><td className="px-3 py-6 text-center text-muted-foreground" colSpan={5}>No students in this section.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
