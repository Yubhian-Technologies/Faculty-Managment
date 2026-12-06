"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useToast } from "@/hooks/useToast";
import { managementMeetingsApi } from "@/lib/meetings/client";
import { MeetingList } from "./MeetingList";
import { StateView } from "./StateView";

// Management > Meetings: read-only history of one college at a time.

export function ManagementMeetings() {
  const { toast } = useToast();
  const [colleges, setColleges] = useState<{ id: string; name: string }[]>([]);
  const [collegeId, setCollegeId] = useState("");

  useEffect(() => {
    managementMeetingsApi.colleges()
      .then((r) => { setColleges(r.colleges); setCollegeId(r.colleges[0]?.id ?? ""); })
      .catch((e: Error) => toast({ variant: "destructive", title: "Unable to load the colleges.", description: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Meetings" description="HOD meetings with the Principal and Vice Principal, one college at a time. Read only." />
      <select className="h-9 rounded-md border bg-background px-3 text-sm" value={collegeId} onChange={(e) => setCollegeId(e.target.value)} aria-label="College">
        {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {!collegeId && <StateView picture="pick" title="Select a college to see its meetings." />}
      {collegeId && (
        <MeetingList
          resetKey={collegeId} showHod
          tabs={[
            { key: "all", label: "All", query: { scope: "college" }, empty: "No meetings in this college." },
            { key: "open", label: "Running", query: { scope: "college", status: "HELD" }, empty: "No meetings with action items running." },
            { key: "closed", label: "Closed", query: { scope: "college", status: "CLOSED" }, empty: "No closed meetings." },
          ]}
          loader={(q) => managementMeetingsApi.list(collegeId, { status: q.status, cursor: q.cursor })}
          hrefFor={(m) => `/management/meetings/${m.id}?collegeId=${collegeId}`}
        />
      )}
    </div>
  );
}
