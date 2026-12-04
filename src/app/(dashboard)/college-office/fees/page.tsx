"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { FeeCollect } from "@/components/fees/FeeCollect";
import { FeeDashboard } from "@/components/fees/FeeDashboard";
import { feeGet, type FeeOptions } from "@/components/fees/feeApi";
import { cn } from "@/lib/utils";

// College Office > Fees, for this college only (no ?collegeId: the server uses the session's - requireFeesCollector):
//  - Dashboard: the same fee position Accounts see (raised, collected, balance, overdue, by branch / category /
//    class / bank account, defaulters, money in by date and mode, online payments) - read only.
//  - Collect: take students' fees at the counter, the same Collect screen Accounts use (CCAvenue QR, cash, cheque,
//    DD, bank transfer; receipt printed). Cancelling a receipt and the Day Book stay with Accounts.
const TABS = [
  { key: "dashboard", label: "Dashboard" },
  { key: "collect", label: "Collect Fees" },
] as const;
type Tab = (typeof TABS)[number]["key"];

export default function CollegeOfficeFeesPage() {
  const [options, setOptions] = useState<FeeOptions | null>(null);
  const [error, setError] = useState("");
  const [academicYear, setAcademicYear] = useState("");
  const [tab, setTab] = useState<Tab>("dashboard");
  useEffect(() => {
    feeGet<FeeOptions>("/api/college/fees/options", "")
      .then((d) => { setOptions(d); setAcademicYear(d.academicYear); })
      .catch((e: Error) => setError(e.message));
  }, []);
  return (
    <div className="space-y-6">
      <PageHeader title="Fees" description="The college's fee position for the year, and taking students' fees at the counter: online through CCAvenue (the student scans a QR and pays by UPI, card or net banking) or cash, cheque, DD and bank transfer." />
      <div className="flex gap-1 border-b" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors", tab === t.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!options && !error && <div className="h-24 animate-pulse rounded-lg bg-muted" />}
      {options && academicYear && tab === "dashboard" && <FeeDashboard collegeId="" options={options} academicYear={academicYear} setAcademicYear={setAcademicYear} />}
      {options && academicYear && tab === "collect" && <FeeCollect collegeId="" options={options} academicYear={academicYear} setAcademicYear={setAcademicYear} />}
    </div>
  );
}
