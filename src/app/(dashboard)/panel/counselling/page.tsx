"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { MenteeList } from "@/components/mentoring/MenteeList";
import type { MenteeSummary } from "@/types/mentoring";

export default function PanelMentoringPage() {
  const [students, setStudents] = useState<MenteeSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/college/mentoring/my-mentees")
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { students?: MenteeSummary[]; error?: string };
        if (!r.ok) throw new Error(d.error || "Unable to load your counselees");
        setStudents(d.students ?? []);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div>
      <PageHeader
        title="Counselling"
        description="Students assigned to you by the HOD. Access individual student profiles to monitor attendance, academic performance, and internal assessment marks."
      />
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!students && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
      {students && (
        <MenteeList students={students} basePath="/panel/counselling" empty="No students have been assigned to you for counselling yet." />
      )}
    </div>
  );
}
