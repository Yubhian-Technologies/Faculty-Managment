"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpen, CalendarDays, Megaphone, Pin } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { api } from "@/lib/theatre/client";
import type { HostelAcademicYearEntry, HostelNotice, HostelRule } from "@/types/hostel";

type PortalRes = {
  enabled: boolean;
  hosteller: boolean;
  allotment?: {
    blockName: string;
    area?: string;
    roomNo: string;
    floor: number | null;
    bedNo: number;
  } | null;
  academicDates: HostelAcademicYearEntry[];
  notices: HostelNotice[];
  rules: HostelRule[];
};

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

function fmtDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtDateShort(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function StudentNoticesAndRulesView({ defaultTab = "notices" }: { defaultTab?: "notices" | "rules" }) {
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab") === "rules" ? "rules" : searchParams.get("tab") === "notices" ? "notices" : null;
  const [tab, setTab] = useState<"notices" | "rules">(urlTab ?? defaultTab);
  const [prevUrlTab, setPrevUrlTab] = useState(urlTab);
  if (urlTab !== prevUrlTab) {
    setPrevUrlTab(urlTab);
    if (urlTab) setTab(urlTab);
  }

  const q = useQuery({
    queryKey: ["student", "hostel-portal"],
    refetchOnMount: "always",
    queryFn: () => api<PortalRes>("/api/college/student/me/hostel-portal"),
  });

  if (q.data && !q.data.hosteller) {
    return (
      <div className="space-y-4">
        <PageHeader title="Notices & Guidelines" description="Hostel notices, academic dates, and official rules & guidelines." />
        <p className="text-sm text-muted-foreground">Hostel notices and guidelines are available for hostel students only.</p>
      </div>
    );
  }

  const allot = q.data?.allotment;
  const academicDates = q.data?.academicDates ?? [];
  const notices = q.data?.notices ?? [];
  const rules = q.data?.rules ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notices & Guidelines"
        description={
          allot
            ? `${allot.blockName}${allot.area ? ` (${allot.area})` : ""}${allot.roomNo ? ` · Room ${allot.roomNo}` : ""} · Bed ${allot.bedNo}`
            : "Hostel notices, academic schedule, and official rules & guidelines."
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={tab === "notices" ? "default" : "outline"}
          onClick={() => setTab("notices")}
        >
          <Megaphone className="h-3.5 w-3.5 mr-1.5" />
          Notices &amp; Schedule ({notices.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "rules" ? "default" : "outline"}
          onClick={() => setTab("rules")}
        >
          <BookOpen className="h-3.5 w-3.5 mr-1.5" />
          Rules &amp; Guidelines ({rules.length})
        </Button>
      </div>

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load hostel notices and guidelines."}</span>
          <Button size="sm" variant="outline" onClick={() => { void q.refetch(); }}>Retry</Button>
        </div>
      )}

      {tab === "notices" && (
        <>
          {academicDates.length > 0 && (
            <div className="rounded-xl border bg-card p-4 space-y-2.5">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <CalendarDays className="h-4 w-4 text-primary" />
                <span>Hostel Academic Schedule</span>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {academicDates.map((d) => {
                  const yrText = d.studyYear === 0
                    ? "All Years"
                    : d.studyYear === 1
                      ? "1st Year"
                      : d.studyYear === 2
                        ? "2nd Year"
                        : d.studyYear === 3
                          ? "3rd Year"
                          : d.studyYear === 4
                            ? "4th Year"
                            : `Year ${d.studyYear}`;
                  return (
                    <div key={d.id} className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm">{d.academicYear}</span>
                        <div className="flex items-center gap-1">
                          {d.blockNames && d.blockNames.length > 0 && (
                            <Badge variant="secondary">{d.blockNames.join(", ")}</Badge>
                          )}
                          <Badge variant="outline">{yrText}</Badge>
                        </div>
                      </div>
                      <p>Open Date: <strong>{fmtDate(d.openDate)}</strong></p>
                      <p>Closing Date: <strong>{fmtDate(d.closingDate)}</strong></p>
                      {d.note && <p className="text-muted-foreground">{d.note}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-3">
            {notices.map((n) => (
              <div key={n.id} className="rounded-xl border bg-card p-4 space-y-2">
                {n.pinned && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="default" className="gap-1">
                      <Pin className="h-3 w-3" /> Pinned
                    </Badge>
                  </div>
                )}
                <p className="font-semibold text-base flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-primary shrink-0" />
                  <span>{n.title}</span>
                </p>
                <p className="text-sm whitespace-pre-wrap">{n.message}</p>
                <p className="text-[11px] text-muted-foreground">
                  Shared by {n.postedByName} ({n.postedByRole === "DEPUTY_CHIEF_WARDEN" ? "Dy. Chief Warden" : "Warden"}) · {fmtDateTime(n.createdAtMs)}
                </p>
              </div>
            ))}

            {!notices.length && !q.isError && (
              <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
                {q.isLoading ? "Loading hostel notices..." : "No hostel notices posted yet."}
              </div>
            )}
          </div>
        </>
      )}

      {tab === "rules" && (
        <div className="space-y-3">
          {rules.map((r, idx) => (
            <div key={r.id} className="rounded-xl border bg-card p-4 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">#{idx + 1}</Badge>
                {r.category && <Badge variant="outline">{r.category}</Badge>}
              </div>
              <p className="font-semibold text-base flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary shrink-0" />
                <span>{r.title}</span>
              </p>
              <p className="text-sm whitespace-pre-wrap">{r.description}</p>
              <p className="text-[11px] text-muted-foreground">
                Updated by {r.updatedByName} ({r.updatedByRole === "DEPUTY_CHIEF_WARDEN" ? "Dy. Chief Warden" : "Warden"}) · {fmtDateShort(r.updatedAtMs)}
              </p>
            </div>
          ))}

          {!rules.length && !q.isError && (
            <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              {q.isLoading ? "Loading hostel rules..." : "No hostel rules & guidelines published yet."}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
