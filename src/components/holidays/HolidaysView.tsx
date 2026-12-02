"use client";

import { useEffect, useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { EmptyState } from "@/components/shared/EmptyState";
import { Pagination } from "@/components/shared/Pagination";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { currentAcademicStartYear, academicSessionLabel, recentAcademicSessions } from "@/lib/college/academicSession";
import { holidayScopeLabel } from "@/lib/college/holidayScope";
import { HOLIDAY_TYPE_LABELS, HOLIDAY_CATEGORY_LABELS, HOLIDAY_AUDIENCE_LABELS, SEM_BREAK_LABELS } from "@/types";
import type { Holiday, SemBreak, SummerHoliday } from "@/types";

// The college's holiday list, read-only. Academics / College Office maintain it (academics/holidays).
// Students: their own holidays (the server leaves out ones given to other years / branches).
// Staff (HOD, Faculty): every holiday, with who it is for - a holiday given to some years / branches only names them.
export function HolidaysView({ forStaff = false }: { forStaff?: boolean }) {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [semBreaks, setSemBreaks] = useState<SemBreak[]>([]);
  const [summer, setSummer] = useState<SummerHoliday[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [year, setYear] = useState(() => academicSessionLabel(currentAcademicStartYear()));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    Promise.all([
      fetch("/api/college/holidays").then((r) => (r.ok ? r.json() : { holidays: [] })),
      fetch("/api/college/sem-breaks").then((r) => (r.ok ? r.json() : { semBreaks: [] })),
      fetch("/api/college/summer-holidays").then((r) => (r.ok ? r.json() : { summerHolidays: [] })),
    ])
      .then(([h, s, v]) => {
        setHolidays((h as { holidays?: Holiday[] }).holidays ?? []);
        setSemBreaks((s as { semBreaks?: SemBreak[] }).semBreaks ?? []);
        setSummer((v as { summerHolidays?: SummerHoliday[] }).summerHolidays ?? []);
      })
      .catch(() => toast({ title: "Unable to load holidays", variant: "destructive" }))
      .finally(() => setIsLoading(false));
  }, []);

  const years = useMemo(
    () => Array.from(new Set([...recentAcademicSessions(), ...holidays.map((h) => h.academicYear)])).sort().reverse(),
    [holidays]
  );
  const shown = useMemo(() => holidays.filter((h) => h.academicYear === year), [holidays, year]);
  const shownBreaks = useMemo(() => semBreaks.filter((b) => b.academicYear === year), [semBreaks, year]);
  const shownSummer = useMemo(() => summer.filter((s) => s.academicYear === year), [summer, year]);
  const totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = shown.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  return (
    <div className="space-y-6">
      <PageHeader title="Holidays" description="View the official holiday schedule of the academic year." />

      <div className="w-48">
        <Select value={year} onValueChange={(v) => { setYear(v); setPage(1); }}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {years.map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <TableSkeleton />
      ) : (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base flex items-center gap-2"><CalendarDays className="h-4 w-4" />Holidays</CardTitle></CardHeader>
            <CardContent className="p-0">
              {shown.length === 0 ? (
                <div className="p-6"><EmptyState title="No holidays listed" description="Nothing has been added for this academic year yet." /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Occasion</th>
                        <th className="px-4 py-3">Type</th>
                        {forStaff && <th className="px-4 py-3">Applies To</th>}
                        <th className="px-4 py-3">Hostellers</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {paged.map((h) => (
                        <tr key={h.id}>
                          <td className="px-4 py-2.5 whitespace-nowrap">{formatDate(h.date)}</td>
                          <td className="px-4 py-2.5 font-medium text-foreground">{h.name}</td>
                          <td className="px-4 py-2.5">
                            <Badge variant="secondary" className="text-xs">
                              {h.category && h.category !== "REGULAR" ? HOLIDAY_CATEGORY_LABELS[h.category] : HOLIDAY_TYPE_LABELS[h.type]}
                            </Badge>
                          </td>
                          {forStaff && (
                            <td className="px-4 py-2.5 text-xs">
                              <p className="font-medium text-foreground">{holidayScopeLabel(h) || "Whole College"}</p>
                              <p className="text-muted-foreground">{HOLIDAY_AUDIENCE_LABELS[h.appliesTo ?? "BOTH"]}</p>
                            </td>
                          )}
                          <td className="px-4 py-2.5 text-xs text-muted-foreground">
                            {h.hostelersOutingAllowed == null ? "-" : h.hostelersOutingAllowed ? "Outing permitted" : "No outing"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Pagination
                    className="border-t p-3"
                    page={currentPage}
                    pageSize={pageSize}
                    total={shown.length}
                    onPageChange={setPage}
                    onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          {(shownBreaks.length > 0 || shownSummer.length > 0) && (
            <Card>
              <CardHeader><CardTitle className="text-base">Breaks</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-sm">
                {shownBreaks.map((b) => (
                  <p key={b.id}>
                    <span className="font-medium">{SEM_BREAK_LABELS[b.kind]}</span>: {formatDate(b.fromDate)} to {formatDate(b.toDate)}
                    {forStaff && <span className="text-xs text-muted-foreground"> (students only)</span>}
                    {b.hostelersOutingAllowed != null && (
                      <span className="text-xs text-muted-foreground"> - {b.hostelersOutingAllowed ? "outing permitted" : "no outing"}</span>
                    )}
                  </p>
                ))}
                {shownSummer.map((s) => (
                  <p key={s.id}><span className="font-medium">Summer Vacation</span>: {formatDate(s.fromDate)} to {formatDate(s.toDate)}</p>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
