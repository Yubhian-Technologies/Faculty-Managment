"use client";

import Link from "next/link";
import { BadgeCheck, CalendarDays, ListChecks, UserRound } from "lucide-react";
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
  EXPIRED: "Expired - Not Decided",
};

export const ACTION_LABEL: Record<ActionStatus, string> = {
  ASSIGNED: "To Do", RETURNED: "Returned - Revise", SUBMITTED: "Waiting for Review", ACCEPTED: "Accepted",
};

const TONE: Record<string, string> = {
  REQUESTED: "bg-amber-100 text-amber-800", RESCHEDULE_PROPOSED: "bg-amber-100 text-amber-800", ACCEPTED: "bg-blue-100 text-blue-800",
  PLANNED: "bg-blue-100 text-blue-800", HELD: "bg-indigo-100 text-indigo-800", CLOSED: "bg-green-100 text-green-800",
  DECLINED: "bg-red-100 text-red-800", CANCELLED: "bg-muted text-muted-foreground", EXPIRED: "bg-muted text-muted-foreground",
  OVERDUE: "bg-red-100 text-red-800",
  ASSIGNED: "bg-blue-100 text-blue-800", RETURNED: "bg-red-100 text-red-800", SUBMITTED: "bg-amber-100 text-amber-800",
};

/** The status a meeting shows: "Overdue: Not Planned" for an accepted meeting whose day passed with no coordinator. */
export const meetingPill = (m: Pick<Meeting, "status" | "date">): { status: string; label?: string } =>
  m.status === "ACCEPTED" && m.date < todayIST() ? { status: "OVERDUE", label: "Overdue: Not Planned" } : { status: m.status };

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return <Badge variant="outline" className={`border-0 ${TONE[status] ?? ""}`}>{label ?? STATUS_LABEL[status as MeetingStatus] ?? ACTION_LABEL[status as ActionStatus] ?? status}</Badge>;
}

export const whenOf = (m: Pick<Meeting, "date" | "startTime" | "endTime">) =>
  `${dmy(m.date)}, ${m.startTime}${m.endTime ? ` - ${m.endTime}` : ""}`;

/** Today as YYYY-MM-DD in IST (the server's day), for "today" / "overdue" hints only; the server decides everything else. */
const ROLE_LABEL = { PRINCIPAL: "Principal", VICE_PRINCIPAL: "Vice Principal" } as const;

/** "RAVI KUMAR (Principal)" - who accepted the meeting; a name that already says its post ("... (College Admin)") stays as it is. */
export function acceptedByOf(m: Pick<Meeting, "leader" | "decision"> & Pick<Partial<Meeting>, "kind">): string | null {
  const name = m.leader?.name ?? (m.decision?.decision === "ACCEPT" ? m.decision.byName : undefined);
  if (!name) return null;
  const role = m.leader?.role ?? (m.decision?.decision === "ACCEPT" ? m.decision.byRole : undefined);
  return role && !name.includes("(") ? `${name} (${ROLE_LABEL[role]})` : name;
}

export const todayIST = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

const ACCENT: Record<string, string> = {
  REQUESTED: "bg-amber-400", RESCHEDULE_PROPOSED: "bg-amber-400", ACCEPTED: "bg-blue-500", PLANNED: "bg-blue-500",
  HELD: "bg-indigo-500", CLOSED: "bg-green-500", DECLINED: "bg-red-500", CANCELLED: "bg-muted-foreground/40",
};

export function MeetingRow({ m, href, showHod }: { m: Meeting; href: string; showHod?: boolean }) {
  const today = m.date === todayIST() && (m.status === "PLANNED" || m.status === "ACCEPTED");
  return (
    <Link href={href} className="group relative block overflow-hidden rounded-xl border bg-card p-4 pl-5 shadow-sm transition hover:border-primary hover:shadow-md">
      <span className={`absolute inset-y-0 left-0 w-1 ${ACCENT[m.status] ?? "bg-muted"}`} aria-hidden />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium group-hover:text-primary">{m.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{m.typeName} · {m.departmentName}{showHod ? ` · ${m.hodName}` : ""}</p>
        </div>
        <div className="flex items-center gap-2">
          {today && <Badge>Today</Badge>}
          {m.actionAwaiting > 0 && <Badge variant="outline" className="border-amber-300 text-amber-800">{m.actionAwaiting} to review</Badge>}
          <StatusPill {...meetingPill(m)} />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{whenOf(m)}</span>
        {acceptedByOf(m) && <span className="inline-flex items-center gap-1"><BadgeCheck className="h-3.5 w-3.5" />{m.kind === "LEADERSHIP" ? "Called by" : "Accepted by"} {acceptedByOf(m)}</span>}
        <span className="inline-flex items-center gap-1"><UserRound className="h-3.5 w-3.5" />{m.coordinator ? m.coordinator.name : "No coordinator yet"}</span>
        {m.actionTotal > 0 && <span className="inline-flex items-center gap-1"><ListChecks className="h-3.5 w-3.5" />{m.actionDone}/{m.actionTotal} actions done</span>}
      </div>
    </Link>
  );
}
