"use client";

import { useEffect, useRef, useState } from "react";
import { Info, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/shared/SkeletonLoader";
import { toast } from "@/hooks/useToast";
import { formatDate, stripLeadingZeros } from "@/lib/utils";
import type { FacultyNorms, PositionNorm, RegulatoryBody } from "@/types";

// Super Admin > Colleges > <college> > Academic Rules: the government-mandated faculty norms used to validate vacancy
// requests (colleges/{id}/settings/general). The college comes from the page - there is no picker here.
const REGULATORY_BODIES: { value: RegulatoryBody; label: string }[] = [
  { value: "UGC", label: "UGC - University Grants Commission" },
  { value: "AICTE", label: "AICTE - All India Council for Technical Education" },
  { value: "NAAC", label: "NAAC - National Assessment and Accreditation Council" },
  { value: "STATE", label: "State Regulatory Body" },
];

const emptyPosition = (): PositionNorm => ({ designation: "", requiredPerDept: 1 });

export function FacultyNormsCard({ collegeId }: { collegeId: string }) {
  const [norms, setNorms] = useState<FacultyNorms | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [regulatoryBody, setRegulatoryBody] = useState<RegulatoryBody>("UGC");
  const [studentFacultyRatio, setStudentFacultyRatio] = useState("15");
  const [teachingHoursPerWeek, setTeachingHoursPerWeek] = useState("16");
  const [defaultMinFacultyPerDept, setDefaultMinFacultyPerDept] = useState("3");
  const [positionNorms, setPositionNorms] = useState<PositionNorm[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsLoading(true);
    fetch(`/api/college/settings/general?collegeId=${encodeURIComponent(collegeId)}`, { signal: ctrl.signal })
      .then((r) => r.json() as Promise<{ settings: FacultyNorms }>)
      .then(({ settings: n }) => {
        setNorms(n);
        setRegulatoryBody(n.regulatoryBody);
        setStudentFacultyRatio(String(n.studentFacultyRatio));
        setTeachingHoursPerWeek(String(n.teachingHoursPerWeek));
        setDefaultMinFacultyPerDept(String(n.defaultMinFacultyPerDept));
        setPositionNorms(n.positionNorms ?? []);
      })
      .catch((err) => {
        if ((err as Error)?.name === "AbortError") return;
        toast({ variant: "destructive", title: "Unable to load settings" });
      })
      .finally(() => setIsLoading(false));
  }, [collegeId]);

  function updatePosition(index: number, field: keyof PositionNorm, value: string | number) {
    setPositionNorms((prev) => prev.map((p, i) => (i === index ? { ...p, [field]: value } : p)));
  }
  function removePosition(index: number) {
    setPositionNorms((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave() {
    const sfr = Number(studentFacultyRatio);
    const thw = Number(teachingHoursPerWeek);
    const dmf = Number(defaultMinFacultyPerDept);
    if (!sfr || sfr < 1 || !thw || thw < 1 || !dmf || dmf < 1) {
      toast({ variant: "destructive", title: "All numeric fields must be positive numbers" });
      return;
    }
    if (positionNorms.some((p) => !p.designation.trim())) {
      toast({ variant: "destructive", title: "All position designations must be filled" });
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/college/settings/general", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          collegeId,
          regulatoryBody,
          studentFacultyRatio: sfr,
          teachingHoursPerWeek: thw,
          defaultMinFacultyPerDept: dmf,
          positionNorms,
        } satisfies Partial<FacultyNorms> & { collegeId: string }),
      });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Faculty norms saved", description: "Changes will be reflected across all vacancy requests." });
    } catch {
      toast({ variant: "destructive", title: "Unable to save" });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-base font-semibold">Faculty Norms</h2>
        <p className="text-sm text-muted-foreground">The government-mandated faculty requirements used to validate this college&apos;s vacancy requests.</p>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <>
          {/* Last updated banner */}
          {norms?.updatedAt && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground rounded-lg border bg-muted/40 px-3 py-2">
              <Info className="h-3.5 w-3.5 shrink-0" />
              Last updated {formatDate(norms.updatedAt)} by {norms.updatedByName ?? "Super Admin"}
            </div>
          )}

          {/* Regulatory Body */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Regulatory Authority</CardTitle>
              <CardDescription>The body whose norms govern faculty requirements for your institutions.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="max-w-sm space-y-2">
                <Label htmlFor="reg-body">Regulatory Body</Label>
                <Select value={regulatoryBody} onValueChange={(v) => setRegulatoryBody(v as RegulatoryBody)}>
                  <SelectTrigger id="reg-body">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REGULATORY_BODIES.map((b) => (
                      <SelectItem key={b.value} value={b.value}>
                        {b.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* Core Ratios */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Fundamental Ratios</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-5 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="sfr">Student : Faculty Ratio</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="sfr"
                      type="number"
                      min={1}
                      max={100}
                      value={studentFacultyRatio}
                      onChange={(e) => setStudentFacultyRatio(stripLeadingZeros(e.target.value))}
                      className="w-24"
                    />
                    <span className="text-sm text-muted-foreground">: 1</span>
                  </div>
                  <p className="text-xs text-muted-foreground">Students per faculty member.</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="thw">Teaching Hours / Week</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="thw"
                      type="number"
                      min={1}
                      max={40}
                      value={teachingHoursPerWeek}
                      onChange={(e) => setTeachingHoursPerWeek(stripLeadingZeros(e.target.value))}
                      className="w-24"
                    />
                    <span className="text-sm text-muted-foreground">hrs</span>
                  </div>
                  <p className="text-xs text-muted-foreground">Required contact hours per week.</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="dmf">Min. Faculty per Department</Label>
                  <Input
                    id="dmf"
                    type="number"
                    min={1}
                    max={50}
                    value={defaultMinFacultyPerDept}
                    onChange={(e) => setDefaultMinFacultyPerDept(stripLeadingZeros(e.target.value))}
                    className="w-24"
                  />
                  <p className="text-xs text-muted-foreground">Default minimum headcount.</p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Cadre-wise Ratio */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base">Cadre-wise Ratio</CardTitle>
                  <CardDescription className="mt-1">Required number for each designation in each department.</CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPositionNorms((prev) => [...prev, emptyPosition()])}
                >
                  <Plus className="h-4 w-4 mr-1" />
                  Add Position
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {positionNorms.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">No positions configured. Choose Add Position to define position norms.</p>
              ) : (
                positionNorms.map((pos, i) => (
                  <div key={i} className="rounded-lg border p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <Badge variant="secondary">Position {i + 1}</Badge>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive hover:text-destructive"
                        onClick={() => removePosition(i)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Designation *</Label>
                        <Input
                          value={pos.designation}
                          onChange={(e) => updatePosition(i, "designation", e.target.value)}
                          placeholder="Assistant Professor"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label className="text-xs">Required per Department</Label>
                        <Input
                          type="number"
                          min={1}
                          max={20}
                          value={pos.requiredPerDept}
                          onChange={(e) => updatePosition(i, "requiredPerDept", Number(e.target.value))}
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Save */}
          <div className="flex justify-end">
            <Button size="lg" onClick={handleSave} loading={isSaving}>
              Save Faculty Norms
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
