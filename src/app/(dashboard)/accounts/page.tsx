"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CalendarDays, CreditCard, FileText, IndianRupee, Landmark, RefreshCw, Wallet } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Kpi, Panel, Tag } from "@/components/dashboard/DashboardParts";
import { useAuthStore } from "@/store/authStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { cn, dmy } from "@/lib/utils";
import type { CandidateApplication, SalaryStructure } from "@/types";
import type { CollegeOverview } from "@/lib/fees/accountsOverview";

// Accounts > Dashboard: every college of the location in one view (api/college/accounts/overview): fee position for
// the current academic year, what waits for Accounts (event requests, payroll to approve / release, refunds, online
// payments not completed), this month's payroll per college, online payments in the last 7 days. Read only - each
// row and card opens the page where the work is done.

type Overview = { academicYear: string; month: string; colleges: CollegeOverview[] };
const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const lakh = (n: number) => (Math.abs(n) >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : Math.abs(n) >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : rupee(n));
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const MONTH = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleString("en-IN", { month: "long", year: "numeric" });
const PAYROLL: Record<string, { label: string; tone: "good" | "warn" | "crit" | "info" }> = {
  DRAFT: { label: "Draft (College Office)", tone: "info" }, RETURNED: { label: "Returned", tone: "warn" },
  SUBMITTED: { label: "Waiting for Approval", tone: "warn" }, APPROVED: { label: "Approved - to Release", tone: "warn" },
  RELEASING: { label: "Releasing", tone: "warn" }, RELEASED: { label: "Released", tone: "good" },
};

export default function AccountsDashboard() {
  const user = useAuthStore((s) => s.user);
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const [fresh, setFresh] = useState(0);
  const q = useQuery({
    queryKey: ["accounts-overview", fresh], staleTime: 60_000,
    queryFn: async () => {
      const r = await fetch(`/api/college/accounts/overview${fresh ? "?fresh=1" : ""}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Unable to load the dashboard.");
      return d as Overview;
    },
  });
  const [structureCount, setStructureCount] = useState<number | null>(null);
  const [pendingOffers, setPendingOffers] = useState<number | null>(null);
  useEffect(() => {
    Promise.all([
      fetch("/api/college/salary-structures").then((r) => r.json() as Promise<{ salaryStructures: SalaryStructure[] }>).then((d) => setStructureCount((d.salaryStructures ?? []).length)),
      fetch("/api/college/candidate-applications?stage=DECISION").then((r) => r.json() as Promise<{ applications: CandidateApplication[] }>)
        .then((d) => setPendingOffers((d.applications ?? []).filter((a) => a.status !== "REJECTED").length)),
    ]).catch(() => {});
  }, []);

  const cs = q.data?.colleges ?? [];
  const withFees = cs.filter((c) => c.fees);
  const sum = (f: (x: NonNullable<CollegeOverview["fees"]>) => number) => withFees.reduce((n, c) => n + f(c.fees!), 0);
  const t = q.data ? {
    raised: sum((f) => f.raised), payable: sum((f) => f.payable), collected: sum((f) => f.collected), balance: sum((f) => f.balance),
    overdue: sum((f) => f.overdue), overdueStudents: sum((f) => f.overdueStudents), students: sum((f) => f.students),
    govtShare: sum((f) => f.govtShare), govtReceived: sum((f) => f.govtReceived), today: sum((f) => f.today), todayCount: sum((f) => f.todayCount), month: sum((f) => f.month),
  } : null;
  const loading = q.isLoading, error = q.isError;
  const feesHref = (id: string) => `/accounts/fees?collegeId=${encodeURIComponent(id)}`;

  // What waits for Accounts, college by college.
  const waiting = cs.flatMap((c) => [
    c.eventRequests > 0 && { key: `${c.id}-ev`, text: `${c.eventRequests} event request${c.eventRequests === 1 ? "" : "s"} to decide`, college: c.name, href: `/accounts/event-requests?collegeId=${c.id}`, tone: "warn" as const },
    c.payroll?.status === "SUBMITTED" && { key: `${c.id}-pr`, text: `${MONTH(c.payroll.month)} payroll waiting for approval`, college: c.name, href: `/accounts/payroll?collegeId=${c.id}`, tone: "warn" as const },
    c.payroll?.status === "APPROVED" && { key: `${c.id}-pa`, text: `${MONTH(c.payroll.month)} payroll approved - release it`, college: c.name, href: `/accounts/payroll?collegeId=${c.id}`, tone: "warn" as const },
    (c.fees?.needsRefund ?? 0) > 0 && { key: `${c.id}-rf`, text: `${c.fees!.needsRefund} online payment${c.fees!.needsRefund === 1 ? "" : "s"} to refund (paid twice)`, college: c.name, href: `/accounts/payments?collegeId=${c.id}`, tone: "crit" as const },
    (c.fees?.onlinePending ?? 0) > 0 && { key: `${c.id}-op`, text: `${c.fees!.onlinePending} online payment${c.fees!.onlinePending === 1 ? "" : "s"} not completed yet`, college: c.name, href: `/accounts/payments?collegeId=${c.id}`, tone: "info" as const },
  ]).filter(Boolean) as { key: string; text: string; college: string; href: string; tone: "warn" | "crit" | "info" }[];
  if (pendingOffers) waiting.push({ key: "offers", text: `${pendingOffers} offer letter${pendingOffers === 1 ? "" : "s"} to send`, college: "Hiring", href: "/accounts/hiring", tone: "warn" });

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Hello, ${user?.name ?? "Accounts"}`}
        description={q.data ? `Fees for ${q.data.academicYear}, payroll for ${MONTH(q.data.month)} and what is waiting for you, across ${cs.length} college${cs.length === 1 ? "" : "s"}.` : "Fees, payroll and payments across your colleges."}
        actions={<Button variant="outline" onClick={() => setFresh((n) => n + 1)} loading={q.isFetching}><RefreshCw className="mr-1.5 h-4 w-4" />Refresh</Button>}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <Kpi icon={IndianRupee} label="Total Fee" loading={loading} error={error} value={t ? lakh(t.raised) : "-"} sub={t && <>{t.students.toLocaleString("en-IN")} students · students pay {lakh(t.payable)}</>} href="/accounts/fees" />
        <Kpi icon={Wallet} label="Collected" loading={loading} error={error} value={t ? lakh(t.collected) : "-"} meter={t ? [{ value: Math.min(100, pct(t.collected, t.payable)), color: "var(--primary)" }] : undefined} sub={t && <>{pct(t.collected, t.payable)}% of what students pay</>} href="/accounts/fees" />
        <Kpi icon={CreditCard} label="Balance" loading={loading} error={error} value={t ? lakh(t.balance) : "-"} sub="still to be paid by students" href="/accounts/fees" />
        <Kpi icon={AlertTriangle} label="Overdue" tone={t && t.overdue > 0 ? "crit" : undefined} loading={loading} error={error} value={t ? lakh(t.overdue) : "-"} sub={t && <>{t.overdueStudents.toLocaleString("en-IN")} students past a due date</>} href="/accounts/fees" />
        <Kpi icon={Landmark} label="FR from Government" loading={loading} error={error} value={t ? lakh(t.govtShare) : "-"} meter={t ? [{ value: Math.min(100, pct(t.govtReceived, t.govtShare)), color: "#0f766e" }] : undefined} sub={t && <>Released {lakh(t.govtReceived)} · pending {lakh(Math.max(0, t.govtShare - t.govtReceived))}</>} />
        <Kpi icon={CalendarClock} label="Collected Today" loading={loading} error={error} value={t ? lakh(t.today) : "-"} sub={t && <>{t.todayCount} receipts · this month {lakh(t.month)}</>} href="/accounts/fees" />
      </div>

      <Panel title="Waiting for You" sub="Across your colleges" loading={loading} error={error} onRetry={() => void q.refetch()}>
        {waiting.length === 0 ? <p className="py-4 text-center text-sm text-muted-foreground">Nothing is waiting for you.</p> : (
          <ul className="divide-y text-sm">
            {waiting.map((w) => (
              <li key={w.key}><Link href={w.href} className="flex flex-wrap items-center justify-between gap-2 py-2 hover:text-primary">
                <span>{w.text}</span><span className="flex items-center gap-2 text-xs text-muted-foreground">{w.college}<Tag tone={w.tone}>Open</Tag></span>
              </Link></li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Fees by College" sub={q.data ? `Academic year ${q.data.academicYear} · open a college for its Fee Dashboard, collection and dues` : undefined} loading={loading} error={error} onRetry={() => void q.refetch()}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr>{["College", "Students", "Total Fee", "Collected", "Balance", "Overdue", "FR Pending", "Today"].map((h, i) => <th key={h} className={cn("px-3 py-2 font-medium", i > 0 && "text-right")}>{h}</th>)}</tr></thead>
            <tbody className="divide-y">{cs.map((c) => {
              const f = c.fees;
              return (
                <tr key={c.id} className="hover:bg-muted/30">
                  <td className="px-3 py-2 font-medium"><Link href={feesHref(c.id)} className="hover:text-primary hover:underline">{c.name}</Link></td>
                  {!f ? <td colSpan={7} className="px-3 py-2 text-right text-xs text-muted-foreground">Fees not raised for this year yet</td> : <>
                    <td className="px-3 py-2 text-right tabular-nums">{f.students.toLocaleString("en-IN")}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{lakh(f.raised)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{lakh(f.collected)} <span className="block text-[11px] text-muted-foreground">{pct(f.collected, f.payable)}%</span></td>
                    <td className="px-3 py-2 text-right tabular-nums">{lakh(f.balance)}</td>
                    <td className={cn("px-3 py-2 text-right tabular-nums", f.overdue > 0 && "font-medium text-destructive")}>{f.overdue ? lakh(f.overdue) : "-"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{lakh(Math.max(0, f.govtShare - f.govtReceived))}{f.frNotReleased > 0 && <span className="block text-[11px] text-muted-foreground">{f.frNotReleased} not released</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{f.today ? lakh(f.today) : "-"}</td>
                  </>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={q.data ? `Payroll - ${MONTH(q.data.month)}` : "Payroll"} sub="The College Office prepares and submits; you approve and release" href="/accounts/payroll" linkLabel="Payroll" loading={loading} error={error}>
          <ul className="divide-y text-sm">
            {cs.map((c) => {
              const p = c.payroll;
              const s = p ? PAYROLL[p.status] ?? { label: p.status, tone: "info" as const } : null;
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-medium">{c.name}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {p ? <>{p.employees} employees · net {lakh(p.net)}{p.paidOn ? ` · paid ${dmy(p.paidOn)}` : ""}{p.shortfalls ? <span className="text-destructive"> · {p.shortfalls} shortfall</span> : null}</> : "Not prepared yet"}
                    {s && <Tag tone={s.tone}>{s.label}</Tag>}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="Online Fee Payments - Last 7 Days" sub="CCAvenue, by college" href="/accounts/payments" linkLabel="Payments" loading={loading} error={error}>
          <ul className="divide-y text-sm">
            {withFees.length === 0 && <li className="py-3 text-center text-xs text-muted-foreground">No fees raised yet.</li>}
            {withFees.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium">{c.name}</span>
                <span className="text-xs text-muted-foreground">{c.fees!.online7.success} paid · {lakh(c.fees!.online7.amount)}{c.fees!.online7.failed ? ` · ${c.fees!.online7.failed} failed` : ""}{c.fees!.needsRefund ? <span className="text-destructive"> · {c.fees!.needsRefund} to refund</span> : null}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <div className="flex flex-wrap gap-2">
        {!isHidden("/accounts/fees") && <Button variant="outline" asChild><Link href="/accounts/fees"><IndianRupee className="mr-1.5 h-4 w-4" />Fees · Collect / Dues / Day Book</Link></Button>}
        {!isHidden("/accounts/payroll") && <Button variant="outline" asChild><Link href="/accounts/payroll"><Wallet className="mr-1.5 h-4 w-4" />Payroll</Link></Button>}
        {!isHidden("/accounts/payments") && <Button variant="outline" asChild><Link href="/accounts/payments"><CreditCard className="mr-1.5 h-4 w-4" />Payments</Link></Button>}
        {!isHidden("/accounts/event-requests") && <Button variant="outline" asChild><Link href="/accounts/event-requests"><CalendarDays className="mr-1.5 h-4 w-4" />Event Requests</Link></Button>}
        {!isHidden("/accounts/hiring") && <Button variant="outline" asChild><Link href="/accounts/hiring"><FileText className="mr-1.5 h-4 w-4" />Offer Letters{pendingOffers ? ` (${pendingOffers})` : ""}</Link></Button>}
        {!isHidden("/accounts/salary-structures") && <Button variant="outline" asChild><Link href="/accounts/salary-structures"><Landmark className="mr-1.5 h-4 w-4" />Salary Structures{structureCount != null ? ` (${structureCount})` : ""}</Link></Button>}
      </div>
    </div>
  );
}
