"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, CheckCircle2, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { REVIEWABLE_MODULES } from "@/lib/research/coordinatorReview";
import { useAuthStore } from "@/store/authStore";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { ROLE_LABELS } from "@/types";

// The R&D Coordinator's landing page, laid out like R&D's own: "what is
// waiting on me", module by module, each linking to that module's page.
//
// The difference is where the counts come from. R&D fans out across eleven
// list endpoints; a coordinator's whole queue is already one request
// (api/college/research-review, scoped server-side to the departments they
// hold a seat for), so this counts that single response per module instead -
// and the module pages share its cache.
//
// What counts here is COORDINATOR_REVIEW, the step this role owns. A record
// they have already forwarded sits at PENDING with R&D and is no longer
// theirs to act on, so it is not "awaiting verification" on this page.

const MODULES = Object.entries(REVIEWABLE_MODULES).map(([slug, cfg]) => ({ slug, label: cfg.label }));

interface QueueItem {
  module: string;
  record: { status?: string };
}

export default function RndCoordinatorDashboard() {
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);

  const { data, isLoading, isError } = useQuery({
    // Same key as the module pages, so this shares one fetch with them.
    queryKey: ["rnd-coordinator-queue"],
    queryFn: async () => {
      const res = await fetch("/api/college/research-review");
      const json = await res.json() as { departments?: string[]; items?: QueueItem[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load");
      return { departments: json.departments ?? [], items: json.items ?? [] };
    },
  });

  const departments = data?.departments ?? [];
  const waiting = (data?.items ?? []).filter((i) => i.record.status === "COORDINATOR_REVIEW");
  const total = waiting.length;

  const rows = MODULES
    .map((m) => ({ ...m, pending: waiting.filter((i) => i.module === m.slug).length }))
    .filter((m) => !isHidden(`/rnd-coordinator/${m.slug}`))
    // Only what actually needs verifying - a module with nothing outstanding
    // would just bury the ones that do. On a failed load nothing is shown as
    // up to date; the error state below says so instead.
    .filter((m) => m.pending > 0)
    .sort((a, b) => b.pending - a.pending || a.label.localeCompare(b.label));

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user ? nameFor("dashboardName", { uid: user.uid }, user.name) : "there"}`}
        description={departments.length > 0 ? `${ROLE_LABELS.RND_COORDINATOR} - ${departments.join(", ")}` : ROLE_LABELS.RND_COORDINATOR}
      />

      {!isLoading && !isError && departments.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            You aren&apos;t assigned as an R&amp;D Coordinator for any department.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-4">
            {/* Reads as a warning, not a neutral stat - these are submissions
                blocking someone else until they're looked at. */}
            {!isLoading && total > 0 && (
              <div className="flex items-start gap-2 rounded-lg bg-red-600 px-3 py-2.5 mb-4">
                <AlertTriangle className="h-4 w-4 text-white mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">
                    {total} record{total === 1 ? "" : "s"} awaiting your verification
                  </p>
                  <p className="text-xs text-white/85 mt-0.5">
                    Submitted by faculty of your department across {rows.length} module{rows.length === 1 ? "" : "s"}.
                  </p>
                </div>
              </div>
            )}

            <p className="text-sm font-semibold">Awaiting your review</p>

            {isLoading ? (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 mt-4">
                {MODULES.map((m) => (
                  <div key={m.slug} className="rounded-lg border px-3 py-2.5">
                    <div className="h-3 w-28 rounded bg-muted animate-pulse" />
                    <div className="h-3 w-10 rounded bg-muted animate-pulse mt-2" />
                  </div>
                ))}
              </div>
            ) : isError ? (
              <div className="py-8 text-center">
                <AlertTriangle className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                <p className="text-sm font-medium">Unable to load your queue</p>
                <p className="text-xs text-muted-foreground mt-1">Reload the page; if it continues, contact the administrator.</p>
              </div>
            ) : rows.length === 0 ? (
              <div className="py-8 text-center">
                <CheckCircle2 className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
                <p className="text-sm font-medium">Nothing awaiting verification</p>
                <p className="text-xs text-muted-foreground mt-1">New submissions from your department appear here.</p>
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 mt-4">
                {rows.map((m) => (
                  <Link key={m.slug} href={`/rnd-coordinator/${m.slug}`}>
                    <div className="rounded-lg border border-red-300 px-3 py-2.5 h-full flex items-center justify-between gap-2 transition-colors hover:bg-muted/50 hover:border-primary/40">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{m.label}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{m.pending} awaiting verification</p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <Badge className="border-transparent bg-red-600 text-white hover:bg-red-600">{m.pending}</Badge>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4 text-xs text-muted-foreground">
          You verify your department&apos;s research submissions first; once you forward a record it goes
          to R&amp;D for final approval, and only then does it reach the staff member&apos;s profile.
        </CardContent>
      </Card>
    </div>
  );
}
