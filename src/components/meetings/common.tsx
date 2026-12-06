"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { dmy } from "@/lib/utils";
import type { Meeting, MeetingStatus, ActionStatus } from "@/types/meeting";

export const STATUS_LABEL: Record<MeetingStatus, string> = {
  REQUESTED: "Waiting for Principal / VP",
  RESCHEDULE_PROPOSED: "New Time Proposed",
  ACCEPTED: "Accepted - Plan Needed",
  PLANNED: "Planned",
  HELD: "Held - Actions Running",
  CLOSED: "Closed",
  DECLINED: "Declined",
  CANCELLED: "Cancelled",
};

export const ACTION_LABEL: Record<ActionStatus, string> = {
  ASSIGNED: "To Do", RETURNED: "Returned - Revise", SUBMITTED: "Waiting for Review", ACCEPTED: "Accepted",
};

const TONE: Record<string, string> = {
  REQUESTED: "bg-amber-100 text-amber-800", RESCHEDULE_PROPOSED: "bg-amber-100 text-amber-800", ACCEPTED: "bg-blue-100 text-blue-800",
  PLANNED: "bg-blue-100 text-blue-800", HELD: "bg-indigo-100 text-indigo-800", CLOSED: "bg-green-100 text-green-800",
  DECLINED: "bg-red-100 text-red-800", CANCELLED: "bg-muted text-muted-foreground",
  ASSIGNED: "bg-blue-100 text-blue-800", RETURNED: "bg-red-100 text-red-800", SUBMITTED: "bg-amber-100 text-amber-800",
};

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return <Badge variant="outline" className={`border-0 ${TONE[status] ?? ""}`}>{label ?? STATUS_LABEL[status as MeetingStatus] ?? ACTION_LABEL[status as ActionStatus] ?? status}</Badge>;
}

export const whenOf = (m: Pick<Meeting, "date" | "startTime" | "endTime">) =>
  `${dmy(m.date)}, ${m.startTime}${m.endTime ? ` - ${m.endTime}` : ""}`;

/** Today as YYYY-MM-DD in IST (the server's day), for "today" / "overdue" hints only; the server decides everything else. */
export const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export function MeetingRow({ m, href, showHod }: { m: Meeting; href: string; showHod?: boolean }) {
  return (
    <Link href={href} className="block rounded-lg border bg-card p-4 transition-colors hover:border-primary">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{m.title}</p>
          <p className="text-xs text-muted-foreground">
            {m.typeName} · {m.departmentName}{showHod ? ` · ${m.hodName}` : ""} · {whenOf(m)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {m.date === todayIST() && (m.status === "PLANNED" || m.status === "ACCEPTED") && <Badge>Today</Badge>}
          {m.actionAwaiting > 0 && <Badge variant="outline" className="border-amber-300 text-amber-800">{m.actionAwaiting} to review</Badge>}
          <StatusPill status={m.status} />
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {m.coordinator ? `Coordinator: ${m.coordinator.name}` : "No coordinator yet"}
        {m.actionTotal > 0 ? ` · Actions ${m.actionDone}/${m.actionTotal} done` : ""}
      </p>
    </Link>
  );
}
