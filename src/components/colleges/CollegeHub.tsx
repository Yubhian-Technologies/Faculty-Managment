"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CcavenueCard, PaymentsList } from "@/components/payments/AccountsPayments";
import { WhatsappTemplatesCard } from "@/components/whatsapp/WhatsappTemplatesCard";
import { MidReportSettingsCard } from "@/components/whatsapp/MidReportSettingsCard";
import { VisitorPassWhatsappCard } from "@/components/visitorPasses/SettingsCards";
import { FacultyNormsCard } from "@/components/colleges/FacultyNormsCard";
import { NavVisibilityCard } from "@/components/colleges/NavVisibilityCard";
import { toast } from "@/hooks/useToast";
import { COLLEGE_CATEGORY_LABELS, COLLEGE_TYPE_LABELS } from "@/types";
import type { CcavenueSettingsView, College } from "@/types";

// Super Admin > Colleges > <college>: everything about one college in one place - Overview, Payments (the college fees
// account and the exam fee account, each with its payments), Messaging (WhatsApp), Academic Rules (faculty norms) and
// Menus & Dashboards. The college is fixed by the page, so no card asks for it again.
type Tab = "overview" | "payments" | "messaging" | "academic" | "menus";
const TABS: [Tab, string][] = [["overview", "Overview"], ["payments", "Payments"], ["messaging", "Messaging"], ["academic", "Academic Rules"], ["menus", "Menus & Dashboards"]];
type Account = "fees" | "exam";
type Status = { fees: CcavenueSettingsView | null; exam: CcavenueSettingsView | null; examModule: boolean | null };

const pill = (on: boolean) => `rounded-full px-2.5 py-0.5 text-xs font-semibold ${on ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`;

export function CollegeHub() {
  const router = useRouter();
  const { id: collegeId } = useParams<{ id: string }>();
  const [college, setCollege] = useState<(College & { locationName?: string }) | null>(null);
  const [locationName, setLocationName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const pathname = usePathname();
  const search = useSearchParams();
  // ?tab=payments&account=exam opens that view (also used by links from other pages).
  const asked = search.get("tab");
  const tab: Tab = TABS.some(([k]) => k === asked) ? (asked as Tab) : "overview";
  const account: Account = search.get("account") === "exam" ? "exam" : "fees";
  const [proxyConfigured, setProxyConfigured] = useState(false);
  const [status, setStatus] = useState<Status>({ fees: null, exam: null, examModule: null });
  const [statusKey, setStatusKey] = useState(0);
  function show(next: Tab, acc: Account = account) {
    router.replace(`${pathname}?tab=${next}&account=${acc}`, { scroll: false });
  }

  useEffect(() => {
    let off = false;
    Promise.all([
      fetch("/api/admin/colleges").then((r) => r.json() as Promise<{ colleges?: College[] }>),
      fetch("/api/admin/locations").then((r) => r.json() as Promise<{ locations?: { id: string; name: string }[] }>).catch(() => ({ locations: [] })),
    ]).then(([c, l]) => {
      if (off) return;
      const found = (c.colleges ?? []).find((x) => x.id === collegeId) ?? null;
      setCollege(found);
      setLocationName((l.locations ?? []).find((x) => x.id === found?.locationId)?.name ?? "");
      if (!found) { toast({ variant: "destructive", title: "College not found. It may have been deleted." }); router.push("/super-admin/colleges"); }
    }).catch(() => { if (!off) toast({ variant: "destructive", title: "Unable to load the college" }); })
      .finally(() => { if (!off) setLoaded(true); });
    return () => { off = true; };
  }, [collegeId, router]);

  // The state of both accounts, shown on Overview and refreshed after a save on Payments.
  useEffect(() => {
    let off = false;
    const q = encodeURIComponent(collegeId);
    Promise.all([
      fetch(`/api/college/payments/settings?collegeId=${q}`).then((r) => r.json() as Promise<{ settings?: CcavenueSettingsView }>).catch(() => ({} as { settings?: CcavenueSettingsView })),
      fetch(`/api/admin/settings/exam-fee/${q}`).then((r) => r.json() as Promise<{ enabled?: boolean; settings?: CcavenueSettingsView }>).catch(() => ({} as { enabled?: boolean; settings?: CcavenueSettingsView })),
    ]).then(([f, e]) => { if (!off) setStatus({ fees: f.settings ?? null, exam: e.settings ?? null, examModule: typeof e.enabled === "boolean" ? e.enabled : null }); });
    return () => { off = true; };
  }, [collegeId, tab, statusKey]);

  if (!loaded) return <div className="h-64 animate-pulse rounded-xl bg-muted" />;
  if (!college) return null;
  const category = college.collegeCategory === "TEST" ? "TEST" : "MAIN";

  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader
        title={college.name}
        description={`${college.type ? COLLEGE_TYPE_LABELS[college.type] : "Institution"}${locationName ? ` · ${locationName}` : ""} · ${college.id}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => router.push("/super-admin/colleges")}><ArrowLeft className="mr-2 h-4 w-4" />All Colleges</Button>
            <Button onClick={() => router.push(`/super-admin/colleges/${college.id}/edit`)}><Pencil className="mr-2 h-4 w-4" />Edit Details</Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 border-b" role="tablist" aria-label="College sections">
        {TABS.map(([key, label]) => (
          <button
            key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => show(key)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >{label}</button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle className="text-base">Details</CardTitle></CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
                <dt className="text-muted-foreground">Status</dt><dd><Badge variant={college.isActive ? "default" : "secondary"}>{college.isActive ? "Active" : "Inactive"}</Badge></dd>
                <dt className="text-muted-foreground">Category</dt><dd>{COLLEGE_CATEGORY_LABELS[category]}</dd>
                <dt className="text-muted-foreground">Location</dt><dd>{locationName || "Unassigned"}</dd>
                <dt className="text-muted-foreground">Address</dt><dd>{college.address || "-"}</dd>
                <dt className="text-muted-foreground">Email</dt><dd>{college.contactEmail || "-"}</dd>
                <dt className="text-muted-foreground">Phone</dt><dd>{college.contactPhone || "-"}</dd>
                <dt className="text-muted-foreground">Campus fence</dt><dd>{college.campusLocation ? (college.campusLocation.shape === "circle" ? `Circle, ${college.campusLocation.radiusMeters} m` : "Boundary drawn on the map") : "Not set"}</dd>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">Online Payments</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <div><p className="font-medium">College fees account</p><p className="text-xs text-muted-foreground">Fees, certificates and other college payments</p></div>
                <div className="flex items-center gap-2">
                  <span className={pill(!!status.fees?.enabled)}>{status.fees === null ? "..." : status.fees.enabled ? `On · ${status.fees.env === "LIVE" ? "Live" : "Test"}` : "Off"}</span>
                  <Button size="sm" variant="outline" onClick={() => show("payments", "fees")}>Manage</Button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div><p className="font-medium">Exam fee account</p><p className="text-xs text-muted-foreground">{status.examModule === null ? "..." : status.examModule ? "Exam fees are on for this college" : "Exam fees are off for this college"}</p></div>
                <div className="flex items-center gap-2">
                  <span className={pill(!!status.exam?.enabled)}>{status.exam === null ? "..." : status.exam.enabled ? `On · ${status.exam.env === "LIVE" ? "Live" : "Test"}` : "Off"}</span>
                  <Button size="sm" variant="outline" onClick={() => show("payments", "exam")}>Manage</Button>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle className="text-base">Settings for this college</CardTitle></CardHeader>
            <CardContent className="grid gap-2 text-sm sm:grid-cols-3">
              {([["messaging", "Messaging", "WhatsApp templates, HOD WhatsApp, visitor pass WhatsApp"], ["academic", "Academic Rules", "Faculty norms and regulatory authority"], ["menus", "Menus & Dashboards", "Navigation visibility and dashboard layout"]] as [Tab, string, string][]).map(([key, label, note]) => (
                <button key={key} type="button" onClick={() => show(key)} className="rounded-lg border p-3 text-left hover:bg-muted/50">
                  <p className="font-medium">{label}</p><p className="text-xs text-muted-foreground">{note}</p>
                </button>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {tab === "payments" && (
        <div className="space-y-4">
          <div className="inline-flex rounded-md border p-0.5 text-sm" role="tablist" aria-label="Payment account">
            {([["fees", "College Fees"], ["exam", "Exam Fees"]] as [Account, string][]).map(([key, label]) => (
              <button key={key} role="tab" aria-selected={account === key} type="button" onClick={() => show("payments", key)}
                className={`rounded px-3 py-1.5 font-medium ${account === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{label}</button>
            ))}
          </div>
          {account === "fees" ? (
            <>
              <CcavenueCard key={`f-${collegeId}`} collegeId={collegeId} onProxy={setProxyConfigured} onSaved={() => setStatusKey((k) => k + 1)} />
              <PaymentsList key={`fp-${collegeId}`} collegeId={collegeId} proxyConfigured={proxyConfigured} hideKind="EXAM" />
            </>
          ) : (
            <>
              <CcavenueCard key={`e-${collegeId}`} collegeId={collegeId} mode="EXAM" onProxy={setProxyConfigured} onSaved={() => setStatusKey((k) => k + 1)} />
              <PaymentsList key={`ep-${collegeId}`} collegeId={collegeId} proxyConfigured={proxyConfigured} kind="EXAM" />
            </>
          )}
        </div>
      )}

      {tab === "messaging" && (
        <div className="space-y-4">
          <WhatsappTemplatesCard key={`wt-${collegeId}`} collegeId={collegeId} />
          <MidReportSettingsCard key={`wm-${collegeId}`} collegeId={collegeId} />
          <VisitorPassWhatsappCard key={`wv-${collegeId}`} fixedCollegeId={collegeId} />
        </div>
      )}

      {tab === "academic" && <FacultyNormsCard key={`fn-${collegeId}`} collegeId={collegeId} />}

      {tab === "menus" && (
        <div className="space-y-4">
          <NavVisibilityCard key={`nv-${collegeId}`} collegeId={collegeId} />
          <Card>
            <CardHeader><CardTitle className="text-base">Customise Dashboards</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">Number and reorder the sidebar tabs for a college and role, and add tabs with custom pages. This opens its own page, where you pick {college.name} again.</p>
              <Button asChild><Link href="/super-admin/customize">Open dashboard customiser</Link></Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
