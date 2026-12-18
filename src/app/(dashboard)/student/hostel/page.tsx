"use client";

import Link from "next/link";
import {
  AlertCircle,
  BedDouble,
  BookOpen,
  Building2,
  CalendarDays,
  ChevronRight,
  Megaphone,
  Phone,
  Pin,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { api } from "@/lib/theatre/client";
import type { HostelAcademicYearEntry, HostelNotice, HostelRule } from "@/types/hostel";

export type StudentHostelPortalRes = {
  enabled: boolean;
  hosteller: boolean;
  isRep?: boolean;
  allotment?: {
    blockId: string;
    blockName: string;
    blockCode?: string;
    gender?: string;
    area?: string;
    roomId: string;
    roomNo: string;
    floor: number | null;
    ac?: boolean;
    totalBeds?: number;
    bedNo: number;
  } | null;
  blockStats?: {
    floors: number;
    rooms: number;
    totalBeds: number;
    occupiedBeds: number;
    acBeds: number;
    myRoomOccupied: number;
  } | null;
  roommates?: {
    bedNo: number;
    studentId: string;
    collegeId: string;
    name: string;
    regdNo: string;
    collegeName: string;
    department: string;
    course: string;
    year: number | null;
    isSelf: boolean;
    isRep: boolean;
  }[];
  contacts?: {
    wardens: { uid: string; name: string; mobile: string; email: string }[];
    caretakers: { id: string; name: string; role: string; mobile: string }[];
    reps: { id: string; name: string; regdNo: string }[];
  };
  issueSummary?: { total: number; pending: number; completed: number };
  academicDates: HostelAcademicYearEntry[];
  notices: HostelNotice[];
  rules: HostelRule[];
};

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

function studyYearLabel(y: number): string {
  if (y === 0) return "All Years";
  if (y === 1) return "1st Year";
  if (y === 2) return "2nd Year";
  if (y === 3) return "3rd Year";
  if (y === 4) return "4th Year";
  return `Year ${y}`;
}

export default function StudentMyHostelPage() {
  const q = useQuery({
    queryKey: ["student", "hostel-portal"],
    refetchOnMount: "always",
    queryFn: () => api<StudentHostelPortalRes>("/api/college/student/me/hostel-portal"),
  });

  if (q.data && !q.data.hosteller) {
    return (
      <div className="space-y-4">
        <PageHeader title="My Hostel" description="Room allotment, roommates, wardens, caretakers, and hostel updates." />
        <p className="text-sm text-muted-foreground">The My Hostel dashboard is available for hostel students only.</p>
      </div>
    );
  }

  const allot = q.data?.allotment;
  const stats = q.data?.blockStats;
  const roommates = q.data?.roommates ?? [];
  const contacts = q.data?.contacts;
  const issueSummary = q.data?.issueSummary ?? { total: 0, pending: 0, completed: 0 };
  const academicDates = q.data?.academicDates ?? [];
  const notices = q.data?.notices ?? [];
  const rules = q.data?.rules ?? [];

  const roomCapacity = allot?.totalBeds ?? roommates.length;
  const roomBeds = Array.from({ length: Math.max(roomCapacity, roommates.length) }, (_, idx) => {
    const bedNo = idx + 1;
    return {
      bedNo,
      occupant: roommates.find((r) => r.bedNo === bedNo) ?? null,
    };
  });
  const otherRoommatesCount = roommates.filter((r) => !r.isSelf).length;
  const blockPct = stats && stats.totalBeds > 0 ? Math.round((stats.occupiedBeds / stats.totalBeds) * 100) : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Hostel"
        description={
          allot
            ? `${allot.blockName}${allot.area ? ` (${allot.area})` : ""} · Room ${allot.roomNo || "—"} (${allot.ac ? "AC" : "Non-AC"}) · Bed ${allot.bedNo}`
            : "Your hostel allotment, roommates, block contacts, and updates."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {q.data?.isRep && (
              <Link href="/student/hostel-rep">
                <Button size="sm" variant="outline">
                  <ShieldCheck className="h-4 w-4 mr-1.5" />
                  Hostel Rep Panel
                </Button>
              </Link>
            )}
            <Link href="/student/hostel-issues">
              <Button size="sm">
                <AlertCircle className="h-4 w-4 mr-1.5" />
                Report Issue
              </Button>
            </Link>
          </div>
        }
      />

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load your hostel details."}</span>
          <Button size="sm" variant="outline" onClick={() => { void q.refetch(); }}>Retry</Button>
        </div>
      )}

      {q.data && !allot && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          Your hostel room has not been allotted yet. Once a Warden or Administration assigns your room and bed, your room, roommates, and block contacts will appear here.
        </div>
      )}

      {/* Row 1: Analytics & Key Info Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <BedDouble className="h-3.5 w-3.5" /> My Room &amp; Bed
          </p>
          <p className="text-xl font-semibold">
            {allot ? `Room ${allot.roomNo || "—"}` : "Not Allotted"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {allot
              ? `${allot.floor === 0 ? "Ground Floor" : `Floor ${allot.floor}`} · Bed ${allot.bedNo} · ${allot.ac ? "AC" : "Non-AC"}`
              : "Awaiting room assignment"}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> Block Occupancy
          </p>
          <p className="text-xl font-semibold">
            {stats ? `${stats.occupiedBeds} / ${stats.totalBeds}` : "—"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {stats ? `${blockPct}% filled · ${stats.rooms} rooms · ${stats.floors} floors` : "Block stats unavailable"}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5" /> Roommates
          </p>
          <p className="text-xl font-semibold">
            {allot ? `${roommates.length} / ${roomCapacity}` : "0"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {allot
              ? `${otherRoommatesCount} roommate${otherRoommatesCount === 1 ? "" : "s"} · ${Math.max(0, roomCapacity - roommates.length)} vacant bed${roomCapacity - roommates.length === 1 ? "" : "s"}`
              : "No room allotted"}
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Megaphone className="h-3.5 w-3.5" /> Notices &amp; Issues
          </p>
          <p className="text-xl font-semibold">{notices.length} Notices</p>
          <p className="text-[11px] text-muted-foreground">
            {rules.length} guideline{rules.length === 1 ? "" : "s"} · {issueSummary.pending} pending issue{issueSummary.pending === 1 ? "" : "s"}
          </p>
        </div>
      </div>

      {/* Row 2: Wardens, Caretakers/Ayahs, and Hostel Representatives */}
      {allot && contacts && (
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border bg-card p-4 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Block Warden(s)</p>
            {contacts.wardens.length > 0 ? (
              <div className="space-y-2 text-xs">
                {contacts.wardens.map((w) => (
                  <div key={w.uid} className="space-y-0.5 rounded-lg border bg-muted/20 p-2.5">
                    <p className="font-semibold text-sm">{w.name}</p>
                    {w.mobile && (
                      <a href={`tel:${w.mobile}`} className="text-primary hover:underline inline-flex items-center gap-1">
                        <Phone className="h-3 w-3" /> {w.mobile}
                      </a>
                    )}
                    {w.email && <p className="text-muted-foreground truncate">{w.email}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No warden assigned to {allot.blockName} yet.</p>
            )}
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Caretakers &amp; Ayahs</p>
            {contacts.caretakers.length > 0 ? (
              <div className="space-y-2 text-xs">
                {contacts.caretakers.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 p-2.5">
                    <div>
                      <p className="font-semibold text-sm">{c.name}</p>
                      {c.mobile && (
                        <a href={`tel:${c.mobile}`} className="text-primary hover:underline inline-flex items-center gap-1">
                          <Phone className="h-3 w-3" /> {c.mobile}
                        </a>
                      )}
                    </div>
                    <Badge variant="outline">{c.role === "AYAH" ? "Ayah" : "Caretaker"}</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No caretakers or ayahs assigned yet.</p>
            )}
          </div>

          <div className="rounded-xl border bg-card p-4 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Block Representatives (HRs)</p>
            {contacts.reps.length > 0 ? (
              <div className="space-y-2 text-xs">
                {contacts.reps.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 p-2.5">
                    <span className="font-semibold text-sm">{r.name}</span>
                    <Badge variant="secondary">{r.regdNo || "HR"}</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">No hostel representatives appointed yet.</p>
            )}
          </div>
        </div>
      )}

      {/* Row 3: My Room & Roommates */}
      {allot && (
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-base">
                Room {allot.roomNo} — Bed &amp; Roommates
              </p>
              <p className="text-xs text-muted-foreground">
                {allot.blockName}{allot.area ? ` (${allot.area})` : ""} · {allot.floor === 0 ? "Ground Floor" : `Floor ${allot.floor}`} · {allot.ac ? "AC Room" : "Non-AC Room"}
              </p>
            </div>
            <Badge variant="outline">{roommates.length} / {roomCapacity} Beds Filled</Badge>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left bg-muted/40">
                  <th className="p-2.5">Bed</th>
                  <th className="p-2.5">Student Name</th>
                  <th className="p-2.5">Regd. No</th>
                  <th className="p-2.5">College</th>
                  <th className="p-2.5">Course / Branch / Year</th>
                </tr>
              </thead>
              <tbody>
                {roomBeds.map(({ bedNo, occupant }) => (
                  <tr key={bedNo} className={`border-b last:border-0 ${occupant?.isSelf ? "bg-primary/5" : ""}`}>
                    <td className="p-2.5 font-medium whitespace-nowrap">Bed {bedNo}</td>
                    {occupant ? (
                      <>
                        <td className="p-2.5 font-medium">
                          <span>{occupant.name}</span>{" "}
                          {occupant.isSelf && <Badge variant="default" className="ml-1 text-[10px]">You</Badge>}
                          {occupant.isRep && <Badge variant="secondary" className="ml-1 text-[10px]">HR</Badge>}
                        </td>
                        <td className="p-2.5 whitespace-nowrap">{occupant.regdNo || "—"}</td>
                        <td className="p-2.5 text-xs text-muted-foreground">{occupant.collegeName || "—"}</td>
                        <td className="p-2.5 text-xs text-muted-foreground">
                          {[occupant.course, occupant.department, occupant.year ? `Year ${occupant.year}` : null].filter(Boolean).join(" · ") || "—"}
                        </td>
                      </>
                    ) : (
                      <td colSpan={4} className="p-2.5 text-xs italic text-muted-foreground">Vacant Bed</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Row 4: Academic Schedule & Latest Notices / Guidelines */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-sm inline-flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4 text-primary" />
              Hostel Academic Schedule
            </p>
            <Link href="/student/hostel-notices" className="text-xs font-medium text-primary hover:underline inline-flex items-center">
              View All <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {academicDates.length > 0 ? (
            <div className="space-y-2">
              {academicDates.slice(0, 3).map((d) => (
                <div key={d.id} className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">{d.academicYear}</span>
                    <div className="flex items-center gap-1">
                      {d.blockNames && d.blockNames.length > 0 && (
                        <Badge variant="secondary">{d.blockNames.join(", ")}</Badge>
                      )}
                      <Badge variant="outline">{studyYearLabel(d.studyYear)}</Badge>
                    </div>
                  </div>
                  <p>
                    Open: <strong>{fmtDate(d.openDate)}</strong> · Closing: <strong>{fmtDate(d.closingDate)}</strong>
                  </p>
                  {d.note && <p className="text-muted-foreground">{d.note}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No hostel academic dates published yet.</p>
          )}
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="font-semibold text-sm inline-flex items-center gap-1.5">
              <Megaphone className="h-4 w-4 text-primary" />
              Recent Hostel Notices
            </p>
            <div className="flex items-center gap-3">
              <Link href="/student/hostel-notices?tab=rules" className="text-xs font-medium text-muted-foreground hover:text-primary inline-flex items-center gap-1">
                <BookOpen className="h-3.5 w-3.5" /> Guidelines ({rules.length})
              </Link>
              <Link href="/student/hostel-notices" className="text-xs font-medium text-primary hover:underline inline-flex items-center">
                All Notices <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
          {notices.length > 0 ? (
            <div className="space-y-2">
              {notices.slice(0, 3).map((n) => (
                <div key={n.id} className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-sm inline-flex items-center gap-1.5">
                      {n.pinned && <Pin className="h-3 w-3 text-primary shrink-0" />}
                      <span>{n.title}</span>
                    </p>
                    <span className="text-[11px] text-muted-foreground shrink-0">{n.postedByName}</span>
                  </div>
                  <p className="text-muted-foreground line-clamp-2">{n.message}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No hostel notices posted yet.</p>
          )}
        </div>
      </div>
    </div>
  );
}
