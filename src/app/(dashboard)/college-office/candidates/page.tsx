"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { toast } from "@/hooks/useToast";
import type { Candidate, CandidateApplication, CandidateStatus, OfferLetter, FacultyAccountRequestStatus } from "@/types";

// This page only ever shows DECISION-stage applications ("sent to Accounts"),
// so it's a join view: person fields from Candidate, pipeline fields
// (department, position, status) from the CandidateApplication.
// `closed` mirrors isHiringClosed()'s single-candidate case (hiringPipeline.ts) -
// true only once the faculty account's credentials have actually been created,
// not merely once the offer/decision stage is done.
type OfficeCandidateRow = {
  id: string;
  candidateId: string;
  name: string;
  email: string;
  department: string;
  position: string;
  status: CandidateStatus;
  closed: boolean;
};

export default function CollegeOfficeCandidatesPage() {
  const router = useRouter();
  const [candidates, setCandidates] = useState<OfficeCandidateRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [scope, setScope] = useState<"active" | "past">("active");

  const [loadError, setLoadError] = useState(false);

  // No skeleton on a refetch: the rows stay on screen while they refresh.
  function loadCandidates() {
    Promise.all([
      fetch("/api/college/candidate-applications?stage=DECISION").then((r) => r.json() as Promise<{ applications: CandidateApplication[] }>),
      fetch("/api/college/candidates").then((r) => r.json() as Promise<{ candidates: Candidate[] }>),
      fetch("/api/college/offer-letters").then((r) => r.json() as Promise<{ letters: OfferLetter[] }>).catch(() => ({ letters: [] })),
      fetch("/api/college/faculty-account-requests").then((r) => r.json() as Promise<{ requests: { offerId: string; status: FacultyAccountRequestStatus }[] }>).catch(() => ({ requests: [] })),
    ])
      .then(([appsRes, candsRes, offersRes, accountRequestsRes]) => {
        const personMap = new Map((candsRes.candidates ?? []).map((c) => [c.id, c]));

        // Prefer a non-rejected offer per (candidate, batch) - same rule used
        // across the rest of the Office hiring pipeline.
        const offerByKey = new Map<string, OfferLetter>();
        for (const letter of offersRes.letters ?? []) {
          if (letter.status === "REJECTED") continue;
          const key = `${letter.candidateId}::${letter.batchId}`;
          if (!offerByKey.has(key)) offerByKey.set(key, letter);
        }
        const accountStatusByOfferId = new Map((accountRequestsRes.requests ?? []).map((r) => [r.offerId, r.status]));

        const rows: OfficeCandidateRow[] = (appsRes.applications ?? []).map((a) => {
          const person = personMap.get(a.candidateId);
          const offer = offerByKey.get(`${a.candidateId}::${a.batchId ?? ""}`);
          const accountStatus = offer ? accountStatusByOfferId.get(offer.id) : undefined;
          return {
            id: a.id,
            candidateId: a.candidateId,
            name: person?.name ?? "Unknown",
            email: person?.email ?? "",
            department: a.department,
            position: a.position,
            status: a.status,
            closed: accountStatus === "CREDENTIALS_CREATED" || accountStatus === "COMPLETED",
          };
        });
        setCandidates(rows);
        setLoadError(false);
      })
      .catch(() => {
        setLoadError(true);
        toast({ variant: "destructive", title: "Unable to load candidates." });
      })
      .finally(() => setIsLoading(false));
  }

  useEffect(() => {
    loadCandidates();
    // Principal's decision (which moves a candidate into this list) happens
    // server-side in a different session — refetch on refocus so office staff
    // don't sit behind a stale snapshot from before the decision was made.
    function onFocus() { loadCandidates(); }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);

  const columns: Column<OfficeCandidateRow>[] = [
    {
      key: "name",
      header: "Candidate",
      render: (row) => (
        <div>
          <p className="font-medium">{row.name}</p>
          <p className="text-xs text-muted-foreground">{row.email}</p>
        </div>
      ),
    },
    {
      key: "department",
      header: "Department",
      hideOnMobile: true,
      render: (row) => row.department,
    },
    {
      key: "position",
      header: "Position",
      hideOnMobile: true,
      render: (row) => row.position,
    },
    {
      key: "status",
      header: "Status",
      csvValue: (row) => (row.closed ? "Hiring Complete" : "Sent to Accounts"),
      render: (row) => (
        <div className="flex flex-col gap-1">
          <StatusBadge status={row.status} />
          {row.closed ? (
            <Badge variant="outline" className="border-green-200 bg-green-50 text-green-800">Hiring Complete</Badge>
          ) : (
            <Badge variant="outline" className="border-primary/20 bg-primary/10 text-primary">Sent to Accounts</Badge>
          )}
        </div>
      ),
    },
  ];

  const visibleCandidates = candidates.filter((c) => c.closed === (scope === "past"));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Candidates"
        description={
          scope === "active"
            ? "Principal-approved candidates sent to Accounts for offer letters."
            : "Candidates whose faculty account credentials have been created."
        }
      />

      <SegmentedTabs
        value={scope}
        onChange={(v) => setScope(v as "active" | "past")}
        options={[{ key: "active", label: "Active" }, { key: "past", label: "Past" }]}
      />

      {loadError && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-destructive">Unable to load candidates. Check your connection and try again.</p>
          <Button size="sm" variant="outline" onClick={loadCandidates}>Retry</Button>
        </div>
      )}

      <DataTable
        key={scope}
        data={visibleCandidates}
        columns={columns}
        isLoading={isLoading}
        onRowClick={(r) => router.push(`/candidate-profile/${r.candidateId}`)}
        keyExtractor={(r) => r.id}
        searchPlaceholder="Search candidates..."
        searchKeys={["name", "email", "department", "position"] as (keyof OfficeCandidateRow)[]}
        emptyTitle={scope === "active" ? "No active candidates" : "No completed hirings yet"}
        emptyDescription={
          scope === "active"
            ? "Shortlisted and approved candidates will appear here"
            : "Candidates appear here once their faculty account credentials have been created"
        }
        csvFilename="candidates"
      />
    </div>
  );
}
