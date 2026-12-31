"use client";

import { useEffect, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ExternalLink, Inbox, Search } from "lucide-react";
import { Avatar } from "@/components/shared/Avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuthStore } from "@/store/authStore";
import { formatDateTime } from "@/lib/utils";
import { proofHref } from "@/lib/studentPermissions/proofHref";
import { auditActionText, auditFieldText, auditValueText } from "@/lib/studentPermissions/auditText";
import { loadAudit, registerPage, registerSearch, registerSummary, type PermissionRequestView, type RegisterSeat, type RegisterStudent } from "./api";
import { EVENT_LOCATION_LABELS } from "./eventFields";
import { EmptyState, formatPeriods, formatRange, ListSkeleton, LoadError, stageLabel, StatusBadge } from "./statusBadge";

// The Permissions tab: read only. Seats a login can use: oversight (HOD / Principal / Vice Principal / College Office),
// mentor, class incharge and faculty. Material 3 shapes (tonal surfaces, large corner radius, state layers) built from
// this app's own colour tokens and primitives.

const SURFACE = "rounded-xl border border-border/60 bg-card shadow-sm";
const STATE = "transition-colors hover:bg-primary/[0.06] active:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const SEAT_LABELS: Record<RegisterSeat, string> = { OVERSIGHT: "My Students", MENTOR: "My Mentees", INCHARGE: "My Class", FACULTY: "Involving Me" };
const STATUS_OPTIONS = [["", "All"], ["PENDING", "Pending"], ["APPROVED", "Approved"], ["REJECTED", "Rejected"], ["CANCELLED", "Withdrawn"], ["REVOKED", "Revoked"]] as const;

function useSeats(): RegisterSeat[] {
  const roles = useAuthStore((s) => (s.user?.roles ?? [s.user?.role]) as (string | undefined)[]);
  const has = (...r: string[]) => r.some((x) => roles.includes(x));
  const seats: RegisterSeat[] = [];
  if (has("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE")) seats.push("OVERSIGHT");
  if (has("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL")) seats.push("MENTOR", "INCHARGE", "FACULTY");
  return seats;
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`min-h-10 shrink-0 rounded-lg border px-3 text-sm ${STATE} ${active ? "border-transparent bg-primary/15 font-medium text-primary" : "border-border text-muted-foreground"}`}>
      {children}
    </button>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-primary/[0.07] px-3 py-2">
      <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function ProfileCard({ student }: { student: RegisterStudent }) {
  return (
    <section className={`${SURFACE} flex items-start gap-4 p-4 sm:p-5`} aria-label="Student profile">
      <Avatar name={student.name} photoUrl={student.photoUrl} size="lg" shape="portrait" />
      <div className="min-w-0 space-y-1">
        <h3 className="break-words text-lg font-semibold">{student.name}</h3>
        <p className="text-sm text-muted-foreground">{student.rollNumber}</p>
        <p className="text-sm">{student.department} · Year {student.year} · Section {student.section}</p>
        {(student.mobile || student.email) && (
          <p className="break-words text-xs text-muted-foreground">{[student.mobile, student.email].filter(Boolean).join(" · ")}</p>
        )}
      </div>
    </section>
  );
}

function Detail({ request, onClose }: { request: PermissionRequestView | null; onClose: () => void }) {
  const id = request?.id;
  const audit = useQuery({ queryKey: ["student-permissions", "audit", id], queryFn: () => loadAudit(id!), enabled: !!id });
  const p = request?.payload;
  const files = p ? [...p.proof, ...(p.afterProof?.files ?? [])] : [];
  return (
    <Dialog open={!!request} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {request && p && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words">{p.title}</DialogTitle>
              <DialogDescription>{p.otherCategory || p.categoryLabel} · {request.requesterName}</DialogDescription>
            </DialogHeader>
            <div className="space-y-4 text-sm">
              <StatusBadge request={request} />
              <p className="whitespace-pre-wrap break-words">{p.description}</p>
              <dl className="grid gap-3 rounded-md bg-muted/50 p-3 sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Dates</dt><dd>{formatRange(p.fromDate, p.toDate)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Periods</dt><dd>{formatPeriods(p.periods, p.periodsByDate)}</dd></div>
                {p.eventLocation && <div><dt className="text-xs text-muted-foreground">Event Location</dt><dd>{EVENT_LOCATION_LABELS[p.eventLocation]}</dd></div>}
                {p.guideName && <div><dt className="text-xs text-muted-foreground">Faculty Guide</dt><dd className="break-words">{p.guideName}</dd></div>}
                {p.venue && <div><dt className="text-xs text-muted-foreground">Place</dt><dd className="break-words">{p.venue}</dd></div>}
                <div><dt className="text-xs text-muted-foreground">Department</dt><dd>{request.scope}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Students</dt><dd>{p.students.map((s) => `${s.rollNumber} ${s.name}`).join(", ")}</dd></div>
              </dl>
              <div>
                <h4 className="mb-1.5 font-semibold">Documents</h4>
                {files.length === 0 ? <p className="text-muted-foreground">No documents.</p> : (
                  <ul className="space-y-1">
                    {files.map((f) => (
                      <li key={f.url}>
                        <a href={proofHref(f.url, request.id)} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-primary ${STATE}`}>
                          <ExternalLink className="h-4 w-4 shrink-0" aria-hidden /><span className="break-all">{f.name}</span>
                        </a>
                        {f.uploadedBy?.onBehalf && <span className="text-xs text-muted-foreground"> added by {f.uploadedBy.name} for the student</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h4 className="mb-1.5 font-semibold">Approval Trail</h4>
                <p className="mb-1.5 text-xs text-muted-foreground">Route: {request.chain.map(stageLabel).join(" → ")}</p>
                <ol className="space-y-1.5 border-l-2 border-primary/30 pl-3">
                  {request.history.map((h, i) => (
                    <li key={i}><span className="font-medium">{h.actorName}</span> · {h.action.toLowerCase()}{h.stage ? ` (${stageLabel(h.stage)})` : ""}
                      <span className="block text-xs text-muted-foreground">{formatDateTime(new Date(h.at))}{h.remark ? ` — ${h.remark}` : ""}</span></li>
                  ))}
                </ol>
              </div>
              {!!audit.data?.length && (
                <div>
                  <h4 className="mb-1.5 font-semibold">Audit History</h4>
                  <ul className="space-y-2">
                    {audit.data.map((a) => (
                      <li key={a.id} className="rounded-xl bg-muted/50 p-2.5 text-xs">
                        <p className="font-medium text-foreground">{a.actorName} · {auditActionText(a.action)} · {formatDateTime(new Date(a.at))}</p>
                        {Object.entries(a.changes ?? {}).map(([k, v]) => (
                          <p key={k} className="break-words text-muted-foreground">{auditFieldText(k)}: {auditValueText(k, v.from)} → {auditValueText(k, v.to)}</p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RequestRow({ request, onOpen }: { request: PermissionRequestView; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const p = request.payload;
  return (
    <li className={`${SURFACE} overflow-hidden`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`flex w-full items-center gap-3 p-4 text-left ${STATE}`}>
        <span className="min-w-0 flex-1">
          <span className="block break-words font-medium">{p.title}</span>
          <span className="block text-xs text-muted-foreground">{request.requesterName} · {formatRange(p.fromDate, p.toDate)} · {formatPeriods(p.periods, p.periodsByDate)}</span>
        </span>
        <StatusBadge request={request} />
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2 border-t px-4 py-3 text-sm motion-safe:animate-in motion-safe:fade-in-0">
          <p className="break-words">{p.description}</p>
          <p className="text-xs text-muted-foreground">{p.students.map((s) => `${s.rollNumber} ${s.name}`).join(", ")}</p>
          <Button size="sm" variant="outline" className="rounded-full" onClick={onOpen}>View Full Details</Button>
        </div>
      )}
    </li>
  );
}

export function PermissionRegister() {
  const seats = useSeats();
  const [chosen, setSeat] = useState<RegisterSeat | null>(null);
  const seat = chosen && seats.includes(chosen) ? chosen : seats[0];
  const [status, setStatus] = useState("");
  const [studentId, setStudentId] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<PermissionRequestView | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(t);
  }, [text]);

  const search = useQuery({ queryKey: ["student-permissions", "search", seat, q], queryFn: () => registerSearch(seat!, q), enabled: !!seat && seat !== "FACULTY" && q.length >= 2 });
  const summary = useQuery({ queryKey: ["student-permissions", "summary", seat, studentId], queryFn: () => registerSummary(seat!, studentId || undefined), enabled: !!seat });
  const list = useInfiniteQuery({
    queryKey: ["student-permissions", "register", seat, studentId, status],
    queryFn: ({ pageParam }) => registerPage(seat!, { studentId: studentId || undefined, status: status || undefined, before: pageParam || undefined }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    enabled: !!seat,
  });

  if (!seat) return <EmptyState icon={Inbox} headline="There is nothing to show for your role." />;
  const requests = list.data?.pages.flatMap((p) => p.requests) ?? [];
  const student = list.data?.pages[0]?.student;
  const totals = summary.data;
  const open = (id: string) => { setStudentId(id); setText(""); setQ(""); };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="View">
        {seats.map((s) => <Chip key={s} active={s === seat} onClick={() => { setSeat(s); setStudentId(""); setText(""); }}>{SEAT_LABELS[s]}</Chip>)}
      </div>

      {seat !== "FACULTY" && !studentId && (
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input aria-label="Search students" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by Regd. No or Name" className="h-12 rounded-full pl-11" />
          </div>
          {q.length >= 2 && search.data && (
            <ul className={`${SURFACE} divide-y overflow-hidden`}>
              {search.data.length === 0 && <li className="p-3 text-sm text-muted-foreground">No student found.</li>}
              {search.data.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => open(s.id)} className={`flex w-full items-center gap-3 p-3 text-left ${STATE}`}>
                    <Avatar name={s.name} photoUrl={s.photoUrl} size="sm" />
                    <span className="min-w-0 text-sm"><span className="block font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.rollNumber} · {s.department} {s.year}-{s.section}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {studentId && (
        <>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={() => setStudentId("")}><ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />All Students</Button>
          {student && <ProfileCard student={student} />}
        </>
      )}

      {totals && (
        <section aria-label="Approved permission totals" className="space-y-2">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Figure label="Approved Requests" value={totals.requests} />
            <Figure label="Days" value={totals.days} />
            <Figure label="Full Days" value={totals.fullDays} />
            <Figure label="Selected Periods" value={totals.periods} />
          </div>
          {totals.truncated && <p className="text-xs text-amber-800">Totals cover the newest approved requests only; open a student for their full count.</p>}
          {!studentId && totals.students.length > 0 && (
            <details className={`${SURFACE} p-3`}>
              <summary className="cursor-pointer text-sm font-medium">Permissions per Student ({totals.students.length})</summary>
              <ul className="mt-2 divide-y">
                {totals.students.map((s) => (
                  <li key={s.studentId}>
                    <button type="button" onClick={() => open(s.studentId)} className={`flex w-full flex-wrap justify-between gap-x-3 px-1 py-2 text-left text-sm ${STATE}`}>
                      <span>{s.rollNumber} · {s.name}</span>
                      <span className="text-muted-foreground">{s.requests} requests · {s.days} days · {s.periods} periods</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Status">
        {STATUS_OPTIONS.map(([v, label]) => <Chip key={v} active={status === v} onClick={() => setStatus(v)}>{label}</Chip>)}
      </div>

      {list.isLoading ? <ListSkeleton rows={3} />
        : list.isError ? <LoadError message={(list.error as Error).message} onRetry={() => void list.refetch()} />
          : requests.length === 0 ? <EmptyState icon={Inbox} headline="No permission requests here." />
            : <ul className="space-y-3">{requests.map((r) => <RequestRow key={r.id} request={r} onOpen={() => setDetail(r)} />)}</ul>}
      {list.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" className="rounded-full" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Load More</Button>
        </div>
      )}

      <Detail request={detail} onClose={() => setDetail(null)} />
    </div>
  );
}
