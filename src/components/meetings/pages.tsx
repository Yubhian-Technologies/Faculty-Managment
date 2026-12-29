"use client";

import { Suspense, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { MeetingList, type ListTab } from "./MeetingList";
import { MyActions } from "./MyActions";
import { RequestForm } from "./RequestForm";

// ONE Meetings screen per role: the sub-tabs live in the page (?tab=), so the menu has a single entry. Each tab is the
// component that does its job; the server already narrows every list to what the caller may see.

interface HubTab { key: string; label: string; node: ReactNode }

function Hub({ description, tabs }: { description: string; tabs: HubTab[] }) {
  const router = useRouter();
  const path = usePathname();
  const asked = useSearchParams().get("tab");
  const tab = tabs.find((t) => t.key === asked) ?? tabs[0];
  return (
    <div className="space-y-5">
      <PageHeader title="Meetings" description={description} />
      <SegmentedTabs options={tabs.map(({ key, label }) => ({ key, label }))} value={tab.key} onChange={(key) => router.replace(`${path}?tab=${key}`)} />
      <div key={tab.key}>{tab.node}</div>
    </div>
  );
}

const q = (scope: string, status?: string): ListTab["query"] => (status ? { scope, status } : { scope });
const list = (tabs: ListTab[], href: (m: { id: string }) => string, showHod = false) => <MeetingList tabs={tabs} hrefFor={href} showHod={showHod} />;

export function HodMeetingsHome() {
  const router = useRouter();
  const path = usePathname();
  const base = "/hod/meetings";
  const href = (m: { id: string }) => `${base}/${m.id}`;
  return (
    <Suspense fallback={null}>
      <Hub
        description="Request a meeting with the Principal and Vice Principal, plan it, and follow its action items."
        tabs={[
          { key: "requests", label: "My Requests", node: list([
            { key: "all", label: "All", query: q("mine"), empty: "No meeting requests yet. Open New Request to ask the Principal for a meeting.", picture: "no-meetings" },
            { key: "wait", label: "Waiting", query: q("mine", "REQUESTED"), empty: "No requests waiting for the Principal or Vice Principal.", picture: "waiting" },
            { key: "time", label: "New Time Proposed", query: q("mine", "RESCHEDULE_PROPOSED"), empty: "No proposed times to answer.", picture: "new-time" },
            { key: "plan", label: "To Plan", query: q("mine", "ACCEPTED"), empty: "No accepted meetings waiting for a coordinator.", picture: "plan-team" },
            { key: "planned", label: "Planned", query: q("mine", "PLANNED"), empty: "No planned meetings.", picture: "planned" },
            { key: "held", label: "Action Items Running", query: q("mine", "HELD"), empty: "No meetings with action items running.", picture: "running" },
          ], href) },
          { key: "new", label: "New Request", node: <RequestForm detailHref={(id) => `${base}/${id}`} onCancel={() => router.replace(`${path}?tab=requests`)} /> },
          { key: "invited", label: "Invited", node: list([
            { key: "p", label: "Meetings I Attend", query: q("participating"), empty: "You are not invited to any meeting yet.", picture: "no-meetings" },
          ], href, true) },
          { key: "actions", label: "My Action Items", node: <MyActions meetingHref={(id) => `${base}/${id}`} /> },
          { key: "history", label: "History", node: list([
            { key: "closed", label: "Closed", query: q("mine", "CLOSED"), empty: "No closed meetings.", picture: "done" },
            { key: "cancelled", label: "Cancelled", query: q("mine", "CANCELLED"), empty: "No cancelled meetings.", picture: "void" },
            { key: "declined", label: "Declined", query: q("mine", "DECLINED"), empty: "No declined requests.", picture: "void" },
            { key: "expired", label: "Expired", query: q("mine", "EXPIRED"), empty: "No requests expired without a decision.", picture: "void" },
          ], href) },
        ]}
      />
    </Suspense>
  );
}

export function LeadershipMeetingsHome() {
  const router = useRouter();
  const path = usePathname();
  const href = (m: { id: string }) => `/principal/meetings/${m.id}`;
  return (
    <Suspense fallback={null}>
      <Hub
        description="Call a meeting with HODs and faculty of any department, decide the HODs' requests, and follow every meeting of the college."
        tabs={[
          { key: "requests", label: "Requests", node: list([
            { key: "inbox", label: "Waiting for You", query: q("inbox"), empty: "No meeting requests waiting for you.", picture: "done" },
            { key: "time", label: "New Time Proposed", query: q("college", "RESCHEDULE_PROPOSED"), empty: "No proposed times waiting for the HOD.", picture: "new-time" },
          ], href, true) },
          { key: "upcoming", label: "Upcoming", node: list([
            { key: "accepted", label: "Accepted", query: q("college", "ACCEPTED"), empty: "No accepted meetings waiting to be planned.", picture: "plan-team" },
            { key: "planned", label: "Planned", query: q("college", "PLANNED"), empty: "No planned meetings.", picture: "planned" },
          ], href, true) },
          { key: "running", label: "Action Items Running", node: list([
            { key: "held", label: "Running", query: q("college", "HELD"), empty: "No meetings with action items running.", picture: "running" },
          ], href, true) },
          { key: "history", label: "History", node: list([
            { key: "all", label: "All", query: q("college"), empty: "No meetings yet.", picture: "history" },
            { key: "closed", label: "Closed", query: q("college", "CLOSED"), empty: "No closed meetings.", picture: "done" },
            { key: "cancelled", label: "Cancelled", query: q("college", "CANCELLED"), empty: "No cancelled meetings.", picture: "void" },
            { key: "expired", label: "Expired", query: q("college", "EXPIRED"), empty: "No requests expired without a decision.", picture: "void" },
          ], href, true) },
          { key: "new", label: "New Meeting", node: <RequestForm asLeadership detailHref={(id) => `/principal/meetings/${id}`} onCancel={() => router.replace(`${path}?tab=upcoming`)} /> },
        ]}
      />
    </Suspense>
  );
}

export function FacultyMeetingsHome() {
  const href = (m: { id: string }) => `/panel/meetings/${m.id}`;
  return (
    <Suspense fallback={null}>
      <Hub
        description="Meetings you coordinate or attend, and the work assigned to you."
        tabs={[
          { key: "coordinating", label: "Coordinating", node: list([{ key: "c", label: "Coordinating", query: q("coordinating"), empty: "You are not coordinating any meeting.", picture: "plan-team" }], href, true) },
          { key: "meetings", label: "My Meetings", node: list([{ key: "p", label: "My Meetings", query: q("participating"), empty: "You have no meetings yet.", picture: "no-meetings" }], href, true) },
          { key: "actions", label: "My Action Items", node: <MyActions meetingHref={(id) => `/panel/meetings/${id}`} /> },
        ]}
      />
    </Suspense>
  );
}
