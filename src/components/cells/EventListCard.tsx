"use client";

import { CalendarDays, CheckCircle2, Clock, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { seatsLeftOf } from "@/lib/cells/registration";
import type { FormView } from "@/lib/cells/registrationService";
import type { CellEventPayload, CellEventRequest } from "@/lib/cells/types";
import { dmy } from "@/lib/utils";
import { ApprovalStepper, DecisionButtons, RequestStatusPill } from "./ApprovalStepper";
import { MONTHS_SHORT, PHASE_LABEL, Pill, Tag, type EventPhase } from "./eventStatus";

// One event as a card, the same on every page: a picture (or the date) on the left; on the right the forum and department, the
// title with its status, a short description, when / where / seats, and a footer with the approval route and the buttons.

export { phaseOf, phaseOfPayload, type EventPhase } from "./eventStatus";

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("");

export function EventListCard({ payload: p, phase, form, request: r, registered, canDecide = false, canCancel = false, viewOnly = false, onAct, onView, footer }: {
  payload: CellEventPayload; phase: EventPhase; form: FormView | null;
  /** The approval request, when the viewer is part of the approval (route, decision buttons, rejection note). Students and plain readers pass none. */
  request?: CellEventRequest; registered?: boolean; canDecide?: boolean; canCancel?: boolean; viewOnly?: boolean;
  onAct?: (a: "APPROVE" | "REJECT" | "CANCEL") => void; onView?: () => void; footer?: React.ReactNode;
}) {
  const last = r?.history[r.history.length - 1];
  const student = registered !== undefined;
  const left = form ? seatsLeftOf(form) : null;
  const full = left === 0 && !registered;
  const scarce = left !== null && left > 0 && (left <= 10 || left <= (form?.capacity ?? 0) * 0.2);
  const [, mo, day] = p.startAt.slice(0, 10).split("-");
  const showRoute = !!r && r.status !== "APPROVED";
  const seats = student
    ? (left === 0 ? "Seats full" : scarce ? "Filling fast" : "Seats available")
    : form?.capacity ? (left === 0 ? `All ${form.capacity} seats taken` : `${left} of ${form.capacity} seats left`) : `${p.capacity ? `Max ${p.capacity}` : "Open seats"}${form ? ` · ${form.registeredCount} registered` : ""}`;

  return (
    <article className="overflow-hidden rounded-xl border bg-card transition-colors hover:border-foreground/20 sm:flex">
      <button type="button" onClick={onView} disabled={!onView} aria-label={`View ${p.title}`} className="relative block h-40 w-full shrink-0 overflow-hidden bg-muted sm:h-auto sm:w-56">
        {p.bannerUrl
          ? <img src={p.bannerUrl} alt="" className="absolute inset-0 size-full object-cover" />
          : <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-foreground"><span className="text-xs font-medium tracking-widest text-muted-foreground">{MONTHS_SHORT[Number(mo) - 1]}</span><span className="text-4xl font-semibold leading-none tabular-nums">{day}</span></span>}
        {p.bannerUrl && <span className="absolute left-3 top-3 rounded-md border bg-background px-2 py-1 text-center"><span className="block text-sm font-semibold leading-none tabular-nums">{day}</span><span className="mt-1 block text-xs text-muted-foreground">{MONTHS_SHORT[Number(mo) - 1]}</span></span>}
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{p.cellName}</span><span aria-hidden>·</span><span>{p.audience === "COLLEGE" ? "Whole college" : p.department}</span><span aria-hidden>·</span>
              <span className="inline-flex items-center gap-2"><span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs font-medium text-foreground">{initials(p.facultyName)}</span>{p.facultyName}</span>
            </p>
            <h3 className="text-lg font-semibold leading-snug tracking-tight">{p.title}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r && (phase === "PENDING" || phase === "CLOSED") ? <RequestStatusPill r={r} /> : <Pill tone={PHASE_LABEL[phase].tone}>{PHASE_LABEL[phase].text}</Pill>}
            {registered && <Pill tone="green"><CheckCircle2 className="size-3.5" />Registered</Pill>}
            {form?.state === "OPEN" && (full ? <Pill tone="red">Event Full</Pill> : <Pill tone="green">Registration Open</Pill>)}
            {form?.state === "SCHEDULED" && <Pill tone="amber">Opens {dmy(form.publishAt.slice(0, 10))}</Pill>}
            {form?.state === "CLOSED" && <Pill tone="muted">Registration Closed</Pill>}
          </div>
        </div>

        <p className="line-clamp-2 text-sm text-muted-foreground">{p.description}</p>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-2"><CalendarDays className="size-4" />{dmy(p.startAt.slice(0, 10))}</span>
          <span className="inline-flex items-center gap-2"><Clock className="size-4" />{p.startAt.slice(11)} to {p.endAt.slice(11)}</span>
          <span className="inline-flex items-center gap-2"><MapPin className="size-4" />{p.venue}</span>
          <span className={`inline-flex items-center gap-2 ${left === 0 ? "font-medium text-destructive" : scarce ? "font-medium text-amber-800" : ""}`}><Users className="size-4" />{seats}</span>
          <Tag>{p.eventType}</Tag><Tag>{p.mode}</Tag>
        </div>
        {p.tags.length > 0 && <div className="flex flex-wrap gap-2">{p.tags.slice(0, 4).map((t) => <span key={t} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t}</span>)}</div>}

        {r?.status === "REJECTED" && last?.remark && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{last.remark}</p>}

        {(showRoute || onView || footer || (r && onAct)) && (
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div className="min-w-0">{showRoute && r ? <ApprovalStepper r={r} /> : null}</div>
            <div className="flex flex-wrap items-center gap-2">
              {onView && <Button size="sm" variant="ghost" onClick={onView}>View Details</Button>}
              {footer}
              {r && onAct && <DecisionButtons r={r} canDecide={canDecide} canCancel={canCancel} viewOnly={viewOnly} onAct={onAct} />}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
