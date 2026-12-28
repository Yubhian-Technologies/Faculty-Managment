"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import type { CollegeFeatureRow } from "@/lib/colleges/featureState";

// Super Admin > Colleges > Compare: one row per feature, one column per college - what is switched on where, and how far
// each college's setup has got. Read only; a college's name opens its page.
export const FEATURE_LABELS: { key: keyof CollegeFeatureRow["features"]; label: string }[] = [
  { key: "feesPayment", label: "Online Fee Payment" },
  { key: "examFees", label: "Exam Fees" },
  { key: "autoWhatsapp", label: "Automatic WhatsApp Messages" },
  { key: "hodWhatsapp", label: "HOD WhatsApp Notifications" },
  { key: "visitorWhatsapp", label: "Visitor Pass WhatsApp" },
  { key: "counselling", label: "Counselling Periods" },
  { key: "singleSource", label: "Faculty Single Source" },
  { key: "facultyGroups", label: "Staff Groups" },
  { key: "otherLeaveGrants", label: "HOD-Enabled Leave Types" },
];

export function CollegeCompare() {
  const [rows, setRows] = useState<CollegeFeatureRow[] | null>(null);
  useEffect(() => {
    let off = false;
    fetch("/api/admin/colleges/features", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ colleges?: CollegeFeatureRow[]; error?: string }>)
      .then((d) => { if (!off) setRows(d.colleges ?? []); })
      .catch(() => { if (!off) { setRows([]); toast({ variant: "destructive", title: "Unable to load the comparison" }); } });
    return () => { off = true; };
  }, []);

  if (!rows) return <div className="h-64 animate-pulse rounded-xl bg-muted" />;
  if (!rows.length) return <p className="py-8 text-center text-sm text-muted-foreground">No colleges yet.</p>;

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[40rem] text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="sticky left-0 bg-muted/50 px-3 py-2">Feature</th>
            {rows.map((c) => (
              <th key={c.id} className="px-3 py-2 normal-case tracking-normal">
                <Link href={`/super-admin/colleges/${c.id}`} className="font-semibold text-foreground hover:underline">{c.name}</Link>
                <div className="mt-0.5 flex gap-1">
                  <Badge variant={c.isActive ? "default" : "secondary"} className="text-[10px] font-normal">{c.isActive ? "Active" : "Inactive"}</Badge>
                  {c.category === "TEST" && <Badge variant="in_progress" className="text-[10px] font-normal">Test</Badge>}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {FEATURE_LABELS.map(({ key, label }) => (
            <tr key={key}>
              <td className="sticky left-0 bg-background px-3 py-2 font-medium">{label}</td>
              {rows.map((c) => {
                const f = c.features[key];
                return (
                  <td key={c.id} className="px-3 py-2">
                    {f.on
                      ? <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><Check className="h-4 w-4" aria-hidden />On</span>
                      : <span className="inline-flex items-center gap-1 text-muted-foreground"><Minus className="h-4 w-4" aria-hidden />Off</span>}
                    {f.detail && <p className="text-xs text-muted-foreground">{f.detail}</p>}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="bg-muted/30">
            <td className="sticky left-0 bg-muted/30 px-3 py-2 font-medium">Setup</td>
            {rows.map((c) => {
              const done = c.checklist.filter((i) => i.done).length;
              const left = c.checklist.filter((i) => !i.done);
              return (
                <td key={c.id} className="px-3 py-2">
                  <Link href={`/super-admin/colleges/${c.id}`} className={`font-medium hover:underline ${left.length ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>{done} of {c.checklist.length} done</Link>
                  {left.length > 0 && <p className="text-xs text-muted-foreground">Missing: {left.map((i) => i.label.replace(/ (created|saved|set|entered)$/, "")).join(", ")}</p>}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
