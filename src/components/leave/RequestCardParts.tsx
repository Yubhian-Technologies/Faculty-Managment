"use client";

// One template for every leave / permission request card: the person (name, then designation · department), then
// Period of Leave, Mobile No and Work Adjustment in the same rows.
import { Avatar } from "@/components/shared/Avatar";
import { dmy, formatDate } from "@/lib/utils";

export function RequestHead({ name, designation, department, children }: {
  name: string; designation?: string; department?: string;
  /** Leave type, balance, status - on the right. */
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Avatar name={name} size="sm" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-semibold leading-tight">{name}</p>
        {(designation || department) && <p className="text-sm text-muted-foreground">{[designation, department].filter(Boolean).join(" · ")}</p>}
      </div>
      {children && <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{children}</div>}
    </div>
  );
}

export function LeaveBalanceNote({ balance }: { balance?: { remaining: number; entitled: number } }) {
  if (!balance) return null;
  return (
    <span className="text-xs tabular-nums text-muted-foreground" title="Days left, with requests still being decided already counted">
      Balance: {balance.remaining} of {balance.entitled}
    </span>
  );
}

export function RequestRows({ periodLabel = "Period of Leave", period, mobileNo, adjustment }: {
  periodLabel?: string; period: React.ReactNode; mobileNo?: string;
  /** Left out for a short permission: it arranges no substitutes. */
  adjustment?: React.ReactNode;
}) {
  return (
    <dl className="mt-3 grid gap-x-3 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr]">
      <dt className="text-xs text-muted-foreground sm:pt-0.5">{periodLabel}</dt>
      <dd>{period}</dd>
      <dt className="text-xs text-muted-foreground sm:pt-0.5">Mobile No</dt>
      <dd>{mobileNo ? <a href={`tel:${mobileNo}`} className="text-primary hover:underline" onClick={(e) => e.stopPropagation()}>{mobileNo}</a> : "Not on record"}</dd>
      {adjustment !== undefined && (
        <>
          <dt className="text-xs text-muted-foreground sm:pt-0.5">Work Adjustment</dt>
          <dd className="space-y-0.5">{adjustment}</dd>
        </>
      )}
    </dl>
  );
}

interface CoverPick { date: string; periodNumber: number; timetableSlotId: string; subjectName: string; sectionName?: string; substituteFacultyId: string; substituteFacultyName: string }

export interface LeaveRowsData {
  fromDate: unknown; toDate: unknown; totalDays?: number; isLongLeave?: boolean;
  periodSubstitutions?: CoverPick[]; pendingPeriodSubstitutions?: CoverPick[];
  classesNotArranged?: number; handoverToName?: string; requesterMobileNo?: string;
}

/** What to say when no substitute is named. "No Classwork" only when the leave is known to touch no class. */
export const noCoverText = (r: Pick<LeaveRowsData, "isLongLeave" | "classesNotArranged">) =>
  r.isLongLeave
    ? "Long Leave Replacements (arranged by the HOD)"
    : r.classesNotArranged === 0
      ? "No Classwork"
      : r.classesNotArranged
        ? `Not arranged: ${r.classesNotArranged} class${r.classesNotArranged === 1 ? "" : "es"}`
        : "No substitute named";

export const periodText = (r: Pick<LeaveRowsData, "fromDate" | "toDate" | "totalDays">) =>
  `${formatDate(r.fromDate as never)} - ${formatDate(r.toDate as never)}${r.totalDays ? ` · ${r.totalDays} day${r.totalDays === 1 ? "" : "s"}` : ""}`;

export function LeaveRows({ request: r, nameOf = (_, name) => name }: { request: LeaveRowsData; nameOf?: (facultyId: string, name: string) => string }) {
  const cover = [
    ...(r.periodSubstitutions ?? []).map((p) => ({ ...p, waiting: false })),
    ...(r.pendingPeriodSubstitutions ?? []).map((p) => ({ ...p, waiting: true })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.periodNumber - b.periodNumber);
  return (
    <RequestRows
      period={periodText(r)}
      mobileNo={r.requesterMobileNo}
      adjustment={
        <>
          {cover.map((p) => (
            <p key={`${p.date}|${p.timetableSlotId}`}>
              {dmy(p.date)} P{p.periodNumber} {p.subjectName}{p.sectionName ? ` (${p.sectionName})` : ""} - {nameOf(p.substituteFacultyId, p.substituteFacultyName)}
              {p.waiting && <span className="text-xs text-muted-foreground"> (awaiting acceptance)</span>}
            </p>
          ))}
          {cover.length === 0 && <p>{noCoverText(r)}</p>}
          {r.handoverToName && <p>Other duties handed to {r.handoverToName}</p>}
        </>
      }
    />
  );
}
