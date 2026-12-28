"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { formatDateTime } from "@/lib/utils";
import { SYLLABUS_STATUS_LABEL } from "@/lib/subjects/syllabus";
import type { SubjectSyllabusStatus } from "@/types";

// Academics (Dean Academics): the subject syllabi the HODs prepare - waiting to be frozen first, then frozen,
// returned and drafts. Each opens the syllabus to freeze / return it, or (frozen) to change it with a record.

interface Item {
  subjectId: string; subjectName: string; subjectCode: string; courseName: string; regulation: string;
  status: SubjectSyllabusStatus; units: number; cos: number;
  submittedAt: string | null; submittedByName: string | null; frozenAt: string | null; frozenByName: string | null; updatedAt: string; returnRemarks: string | null;
}

const TABS: { key: SubjectSyllabusStatus; label: string }[] = [
  { key: "SUBMITTED", label: "To Freeze" },
  { key: "FROZEN", label: "Frozen" },
  { key: "RETURNED", label: "Returned" },
  { key: "DRAFT", label: "Drafts (HOD)" },
];
const EMPTY: Record<SubjectSyllabusStatus, string> = {
  SUBMITTED: "No syllabus is waiting to be frozen.",
  FROZEN: "No syllabus is frozen yet.",
  RETURNED: "No syllabus is with an HOD for changes.",
  DRAFT: "No HOD has a syllabus in draft.",
};
const BADGE: Record<SubjectSyllabusStatus, "pending" | "approved" | "rejected" | "in_progress"> = {
  SUBMITTED: "pending", FROZEN: "approved", RETURNED: "rejected", DRAFT: "in_progress",
};
const when = (iso?: string | null) => (iso ? formatDateTime(new Date(iso)) : "");

export default function SyllabusApprovalsPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<SubjectSyllabusStatus>("SUBMITTED");

  useEffect(() => {
    fetch("/api/college/syllabus-approvals")
      .then(async (r) => { const d = (await r.json()) as { items?: Item[]; error?: string }; if (!r.ok) throw new Error(d.error); setItems(d.items ?? []); })
      .catch(() => setError("Unable to load the syllabi. Reload the page to try again."));
  }, []);

  const count = (k: SubjectSyllabusStatus) => (items ?? []).filter((i) => i.status === k).length;
  const shown = useMemo(() => (items ?? []).filter((i) => i.status === tab), [items, tab]);

  return (
    <div className="space-y-6">
      <PageHeader className="mb-0" title="Syllabus Approvals" description="Freeze each syllabus the HODs submit, or return it with remarks. Every later change is recorded." />
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}

      <SegmentedTabs
        options={TABS.map((t) => ({ key: t.key, label: items ? `${t.label} (${count(t.key)})` : t.label }))}
        value={tab}
        onChange={(k) => setTab(k as SubjectSyllabusStatus)}
      />

      {items === null && !error ? (
        <Card className="space-y-3 p-4" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-shimmer rounded-md" />)}
        </Card>
      ) : error ? null : shown.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">{EMPTY[tab]}</Card>
      ) : (
        <Card className="divide-y overflow-hidden">
          {shown.map((i) => (
            <Link key={i.subjectId} href={`/academics/syllabus-approvals/${encodeURIComponent(i.subjectId)}`} className="flex items-center gap-4 p-4 transition-colors hover:bg-muted">
              <div className="min-w-0 flex-1">
                <p className="break-words text-base font-medium">{i.subjectName} <span className="text-xs text-muted-foreground">{i.subjectCode}</span></p>
                <p className="break-words text-xs text-muted-foreground">
                  {[i.courseName, i.regulation, `${i.units} units`, `${i.cos} COs`].filter(Boolean).join(" · ")}
                  {i.status === "SUBMITTED" && i.submittedAt ? ` · submitted by ${i.submittedByName} on ${when(i.submittedAt)}` : ""}
                  {i.status === "FROZEN" && i.frozenAt ? ` · frozen by ${i.frozenByName} on ${when(i.frozenAt)}` : ""}
                  {i.status === "RETURNED" && i.returnRemarks ? ` · ${i.returnRemarks}` : ""}
                </p>
              </div>
              <Badge variant={BADGE[i.status]} className="shrink-0">{SYLLABUS_STATUS_LABEL[i.status]}</Badge>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          ))}
        </Card>
      )}
    </div>
  );
}
