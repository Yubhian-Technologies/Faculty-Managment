"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Users, ScrollText, TrendingUp, LayoutDashboard, CalendarClock, UserCog, Settings2, Plus, Check, Circle } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/authStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { useAdminColleges } from "@/hooks/useAdminColleges";
import { FEATURE_LABELS } from "@/components/colleges/CollegeCompare";
import type { CollegeFeatureRow, ChecklistItem } from "@/lib/colleges/featureState";

interface Stats {
  colleges: number;
  activeColleges: number;
}

interface DashboardStats {
  activeUsers: number;
  ongoingHirings: number;
  auditEvents: number;
  auditWindowDays: number;
  systemHealth: { firestore: boolean; authentication: boolean; storage: boolean };
}

export default function SuperAdminDashboard() {
  const user = useAuthStore((s) => s.user);
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = useCallback(
    (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems),
    [user, hiddenModules, hiddenItems]
  );
  // Batch 2 example: shared hook with staleTime 5m — cached across admin pages
  const { data: collegesData } = useAdminColleges();
  const stats: Stats | null = useMemo(() => {
    if (!collegesData) return null;
    return {
      colleges: collegesData.length,
      activeColleges: collegesData.filter((c) => c.isActive).length,
    };
  }, [collegesData]);
  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null);

  const [rows, setRows] = useState<CollegeFeatureRow[] | null>(null);
  useEffect(() => {
    fetch("/api/admin/colleges/features", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ colleges?: CollegeFeatureRow[] }>)
      .then((d) => setRows(d.colleges ?? []))
      .catch(() => setRows([]));
  }, []);

  useEffect(() => {
    fetch("/api/admin/dashboard-stats")
      .then((r) => r.json() as Promise<DashboardStats>)
      .then(setDashboardStats)
      .catch(() => {});
  }, []);

  const statCards = useMemo(
    () => [
      {
        label: "Total Colleges",
        value: stats ? String(stats.colleges) : "-",
        sub: stats ? `${stats.activeColleges} active` : undefined,
        icon: Building2,
        color: "text-blue-600 bg-blue-50",
      },
      {
        label: "Active Users",
        value: dashboardStats ? String(dashboardStats.activeUsers) : "-",
        icon: Users,
        color: "text-green-600 bg-green-50",
      },
      {
        label: "Ongoing Hirings",
        value: dashboardStats ? String(dashboardStats.ongoingHirings) : "-",
        icon: TrendingUp,
        color: "text-orange-600 bg-orange-50",
      },
      {
        label: "Audit Events",
        value: dashboardStats ? String(dashboardStats.auditEvents) : "-",
        sub: dashboardStats ? `last ${dashboardStats.auditWindowDays} days` : undefined,
        icon: ScrollText,
        color: "text-purple-600 bg-purple-50",
      },
    ],
    [stats, dashboardStats]
  );

  const healthChecks = useMemo(
    () =>
      dashboardStats
        ? [
            { label: "Firestore", ok: dashboardStats.systemHealth.firestore },
            { label: "Authentication", ok: dashboardStats.systemHealth.authentication },
            { label: "Storage", ok: dashboardStats.systemHealth.storage },
          ]
        : [
            { label: "Firestore", ok: undefined },
            { label: "Authentication", ok: undefined },
            { label: "Storage", ok: undefined },
          ],
    [dashboardStats]
  );

  const hub = (id: string, tab?: string) => `/super-admin/colleges/${id}${tab ? `?tab=${tab}` : ""}`;
  const fixHref = (id: string, i: ChecklistItem) =>
    i.tab === "users" ? "/super-admin/users"
      : i.tab === "edit" ? `/super-admin/colleges/${id}/edit`
      : `${hub(id, i.tab)}${i.tab === "payments" && i.account ? `&account=${i.account}` : ""}`;
  const todo = (rows ?? []).flatMap((r) => r.checklist.filter((i) => !i.done).map((i) => ({ r, i })));
  const tabs: [string, string][] = [["features", "Features"], ["payments", "Payments"], ["messaging", "Messaging"], ["academic", "Academic Rules"], ["menus", "Menus"]];
  const groupLinks = [
    { href: "/super-admin/leave-policy", icon: CalendarClock, label: "Leave Policy", note: "Rules for every college" },
    { href: "/super-admin/customize", icon: LayoutDashboard, label: "Customise Dashboards", note: "Role dashboards and menus" },
    { href: "/super-admin/users", icon: Users, label: "All Users", note: "Create and edit logins" },
    { href: "/super-admin/role-assignments", icon: UserCog, label: "Role Assignments", note: "Who holds which seat" },
    { href: "/super-admin/audit-logs", icon: ScrollText, label: "Audit Logs", note: "Every change, with who made it" },
    { href: "/super-admin/settings", icon: Settings2, label: "Settings", note: "Change password" },
  ].filter((a) => !isHidden(a.href));

  return (
    <div className="space-y-8">
      <PageHeader
        title={`Welcome, ${user?.name ?? "Admin"}`}
        description="Every college and every setting, one click away."
        actions={
          !isHidden("/super-admin/colleges") && (
            <Button asChild>
              <Link href="/super-admin/colleges/new"><Plus className="mr-2 h-4 w-4" />Add College</Link>
            </Button>
          )
        }
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {statCards.map((stat) => (
          <Card key={stat.label}>
            <CardContent className="flex items-center gap-3 p-4">
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${stat.color}`}>
                <stat.icon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{stat.label}</p>
                <p className="text-xl font-bold">{stat.value}</p>
                {stat.sub && <p className="text-xs text-muted-foreground">{stat.sub}</p>}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Colleges</h2>
        {!rows ? (
          <div className="grid gap-4 md:grid-cols-2"><div className="h-56 animate-pulse rounded-xl bg-muted" /><div className="h-56 animate-pulse rounded-xl bg-muted" /></div>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No colleges yet.</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((r) => {
              const done = r.checklist.filter((i) => i.done).length;
              const pct = r.checklist.length ? Math.round((done / r.checklist.length) * 100) : 100;
              return (
                <Card key={r.id}>
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-base">
                        <Link href={hub(r.id)} className="hover:underline">{r.name}</Link>
                      </CardTitle>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.isActive ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground"}`}>
                        {r.isActive ? "Active" : "Inactive"}{r.category === "TEST" ? " · Test" : ""}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} /></div>
                      <span>Setup {done} of {r.checklist.length}</span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-wrap gap-1.5">
                      {FEATURE_LABELS.map(({ key, label }) => {
                        const on = r.features[key].on;
                        return (
                          <span key={key} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${on ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "text-muted-foreground"}`}>
                            {on ? <Check className="h-3 w-3" /> : <Circle className="h-2.5 w-2.5" />}{label}
                          </span>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {tabs.map(([t, label]) => (
                        <Button key={t} variant="outline" size="sm" asChild><Link href={hub(r.id, t)}>{label}</Link></Button>
                      ))}
                      <Button variant="ghost" size="sm" asChild><Link href={`/super-admin/colleges/${r.id}/edit`}>Edit Details</Link></Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {todo.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Needs Setup · {todo.length}</h2>
          <Card>
            <CardContent className="divide-y p-0">
              {todo.map(({ r, i }) => (
                <Link key={`${r.id}-${i.key}`} href={fixHref(r.id, i)} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/50">
                  <span><span className="font-medium">{r.name}</span><span className="text-muted-foreground"> · {i.label}</span></span>
                  <span className="shrink-0 text-xs text-primary">Fix</span>
                </Link>
              ))}
            </CardContent>
          </Card>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">All Colleges</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {groupLinks.map((a) => (
            <Link key={a.href} href={a.href} className="flex items-center gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50">
              <a.icon className="h-5 w-5 shrink-0 text-muted-foreground" />
              <div><p className="text-sm font-medium">{a.label}</p><p className="text-xs text-muted-foreground">{a.note}</p></div>
            </Link>
          ))}
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border px-4 py-3 text-sm">
        <span className="font-medium">System Health</span>
        {healthChecks.map(({ label, ok }) => (
          <span key={label} className="flex items-center gap-1.5">
            <span className={`inline-block h-2 w-2 rounded-full ${ok === undefined ? "animate-pulse bg-muted-foreground/40" : ok ? "bg-green-500" : "bg-red-500"}`} />
            <span className="text-muted-foreground">{label}</span>
            <span className={ok === false ? "text-red-600" : ""}>{ok === undefined ? "Checking…" : ok ? "Operational" : "Error"}</span>
          </span>
        ))}
      </section>
    </div>
  );
}
