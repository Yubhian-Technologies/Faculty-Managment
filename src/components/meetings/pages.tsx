"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { MeetingList, type ListTab } from "./MeetingList";

// The role-specific list screens: only the tabs and links differ, so each is a few lines over MeetingList.

const status = (s: string, scope: string): ListTab["query"] => ({ scope, status: s });

export function HodMeetingsHome() {
  const tabs: ListTab[] = [
    { key: "all", label: "All", query: { scope: "mine" }, empty: "No meeting requests yet. Use New Request to ask the Principal for a meeting." },
    { key: "wait", label: "Waiting", query: status("REQUESTED", "mine"), empty: "No requests waiting for the Principal or Vice Principal." },
    { key: "time", label: "New Time Proposed", query: status("RESCHEDULE_PROPOSED", "mine"), empty: "No proposed times to answer." },
    { key: "plan", label: "To Plan", query: status("ACCEPTED", "mine"), empty: "No accepted meetings waiting for a coordinator." },
    { key: "planned", label: "Planned", query: status("PLANNED", "mine"), empty: "No planned meetings." },
    { key: "held", label: "Action Items Running", query: status("HELD", "mine"), empty: "No meetings with action items running." },
    { key: "closed", label: "Closed", query: status("CLOSED", "mine"), empty: "No closed meetings." },
  ];
  return (
    <div className="max-w-4xl">
      <PageHeader title="Meetings" description="Request a meeting with the Principal and Vice Principal, plan it, and follow its action items."
        actions={<Button asChild><Link href="/hod/meetings/new"><Plus className="mr-1 h-4 w-4" />New Request</Link></Button>} />
      <MeetingList tabs={tabs} hrefFor={(m) => `/hod/meetings/${m.id}`} />
    </div>
  );
}

export function LeadershipMeetingsHome() {
  const tabs: ListTab[] = [
    { key: "inbox", label: "Requests", query: { scope: "inbox" }, empty: "No meeting requests waiting for you." },
    { key: "planned", label: "Planned", query: status("PLANNED", "college"), empty: "No planned meetings." },
    { key: "held", label: "Action Items Running", query: status("HELD", "college"), empty: "No meetings with action items running." },
    { key: "history", label: "History", query: { scope: "college" }, empty: "No meetings yet." },
  ];
  return (
    <div className="max-w-4xl">
      <PageHeader title="Meetings" description="Meeting requests from the HODs, and the college's meeting history." />
      <MeetingList tabs={tabs} showHod hrefFor={(m) => `/principal/meetings/${m.id}`} />
    </div>
  );
}

export function FacultyMeetingsHome() {
  const tabs: ListTab[] = [
    { key: "coordinating", label: "Coordinating", query: { scope: "coordinating" }, empty: "You are not coordinating any meeting." },
    { key: "participating", label: "My Meetings", query: { scope: "participating" }, empty: "You have no meetings yet." },
  ];
  return (
    <div className="max-w-4xl">
      <PageHeader title="Meetings" description="Meetings you coordinate or attend. Open one to write the minutes and manage its action items."
        actions={<Button variant="outline" asChild><Link href="/panel/meeting-actions">My Action Items</Link></Button>} />
      <MeetingList tabs={tabs} showHod hrefFor={(m) => `/panel/meetings/${m.id}`} />
    </div>
  );
}
