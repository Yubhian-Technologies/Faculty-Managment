"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, UserCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { VacancyHeader } from "@/components/hiring/VacancyHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import type { Candidate, CandidateApplication } from "@/types";

type Row = {
  applicationId: string;
  candidate: Candidate;
  isShortlisted: boolean;
};

function sourceLabel(c: Candidate): string {
  switch (c.source) {
    case "CAREERS_PAGE": return "Careers Page";
    case "ADVERTISEMENT": return "Advertisement";
    case "WALK_IN": return "Walk-in";
    case "REFERRAL": return `Referral${c.referralName ? ` · ${c.referralName}` : ""}`;
    default: return c.source;
  }
}

export default function ShortlistPage() {
  const { vacancyId } = useParams<{ vacancyId: string }>();
  const router = useRouter();
  // Bumped after a save so the header moves on to "Schedule Interview".
  const [saved, setSaved] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  async function load() {
    try {
      const [applications, candidates] = await Promise.all([
        fetch("/api/college/candidate-applications").then((r) => r.json() as Promise<{ applications: CandidateApplication[] }>),
        fetch("/api/college/candidates").then((r) => r.json() as Promise<{ candidates: Candidate[] }>),
      ]);
      const candidateMap = new Map((candidates.candidates ?? []).map((c) => [c.id, c]));
      const built = (applications.applications ?? [])
        .filter((a) => a.vacancyRequestId === vacancyId && a.status !== "REJECTED")
        .map((a) => {
          const candidate = candidateMap.get(a.candidateId);
          return candidate ? { applicationId: a.id, candidate, isShortlisted: a.isShortlisted } : null;
        })
        .filter((r): r is Row => r !== null);
      setRows(built);
      setChecked(Object.fromEntries(built.map((r) => [r.applicationId, r.isShortlisted])));
    } catch {
      toast({ variant: "destructive", title: "Unable to load candidates" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vacancyId]);

  const dirty = rows.some((r) => checked[r.applicationId] !== r.isShortlisted);
  const shortlistedCount = rows.filter((r) => checked[r.applicationId]).length;

  async function handleSave() {
    const changed = rows.filter((r) => checked[r.applicationId] !== r.isShortlisted);
    if (changed.length === 0) return;
    setIsSaving(true);
    try {
      const results = await Promise.all(
        changed.map((r) =>
          fetch(`/api/college/candidate-applications/${r.applicationId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ isShortlisted: checked[r.applicationId] }),
          })
        )
      );
      if (results.some((r) => !r.ok)) {
        toast({ variant: "destructive", title: "Unable to update some candidates." });
      } else {
        toast({ variant: "success", title: "Shortlist saved." });
      }
      await load();
      setSaved((n) => n + 1);
    } catch {
      toast({ variant: "destructive", title: "Unable to save the shortlist.", description: "Check your connection." });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={() => router.push("/hod/pipeline")}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Hiring Pipeline
      </button>

      <PageHeader title="Shortlist Candidates" description="Tick the candidates to interview, then save." />

      <VacancyHeader vacancyId={vacancyId} refresh={saved} showAction={!dirty} />

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-xl border animate-shimmer" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed p-8 text-center">
          <UserCheck className="h-10 w-10 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-sm text-muted-foreground">No candidates attached to this hiring request yet.</p>
          <Button className="mt-4" onClick={() => router.push(`/hod/candidates/new?vacancyId=${vacancyId}`)}>Add Candidate</Button>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {rows.map((r) => {
              const c = r.candidate;
              const isChecked = !!checked[r.applicationId];
              return (
                <label
                  key={r.applicationId}
                  htmlFor={`sl-${r.applicationId}`}
                  className={`flex cursor-pointer gap-4 rounded-xl border p-4 transition-colors ${
                    isChecked ? "border-primary bg-primary/10" : "hover:bg-muted"
                  }`}
                >
                  <Checkbox
                    id={`sl-${r.applicationId}`}
                    checked={isChecked}
                    onCheckedChange={() => setChecked((prev) => ({ ...prev, [r.applicationId]: !prev[r.applicationId] }))}
                    className="mt-1"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold">{c.name}</p>
                      <Badge variant="outline" className="text-xs">{sourceLabel(c)}</Badge>
                      {c.bioDataSubmitted && (
                        <Badge variant="secondary" className="text-xs">Bio-data submitted</Badge>
                      )}
                      {isChecked && (
                        <Badge variant="default" className="text-xs">
                          <UserCheck className="h-3 w-3 mr-0.5" /> Shortlisted
                        </Badge>
                      )}
                    </div>
                    <div className="mt-1 grid gap-x-6 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
                      <p>{c.email}</p>
                      <p>{c.phone}</p>
                      {c.residenceAddress && <p className="sm:col-span-2">{c.residenceAddress}</p>}
                    </div>
                    <div className="mt-1.5 flex items-center gap-3">
                      {c.resumeUrl ? (
                        <a
                          href={c.resumeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ExternalLink className="h-3 w-3" /> Resume
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground/60">No resume</span>
                      )}
                      {(c.certificates?.length ?? 0) > 0 && (
                        <span className="text-xs text-muted-foreground">{c.certificates!.length} certificate(s)</span>
                      )}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t bg-background/95 py-3 backdrop-blur">
            <p className="text-sm text-muted-foreground">
              {shortlistedCount} of {rows.length} shortlisted
            </p>
            <Button onClick={() => void handleSave()} loading={isSaving} disabled={!dirty}>
              Save Shortlist
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
