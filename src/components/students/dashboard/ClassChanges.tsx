import { ArrowLeftRight, MapPin, UserRoundCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatTime12h } from "@/lib/timetable/facultyTimetablePdf";
import { cn, dmy } from "@/lib/utils";
import type { ClassChangeKind, StudentClassChange } from "@/lib/students/classChanges";

const CHANGE_LABEL: Record<ClassChangeKind, string> = { SUBSTITUTE: "Substitute", ADJUSTED: "Changed Class" };

const CHANGE_TONE: Record<ClassChangeKind, string> = {
  SUBSTITUTE: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  ADJUSTED: "border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300",
};

export function ChangeBadge({ kind }: { kind: ClassChangeKind }) {
  return <Badge variant="outline" className={cn("rounded-md text-[10px] font-medium", CHANGE_TONE[kind])}>{CHANGE_LABEL[kind]}</Badge>;
}

/** "Today", "Tomorrow" or the weekday, then the date. */
function dayHeading(date: string, today: string): string {
  const at = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const offset = Math.round((at(date).getTime() - at(today).getTime()) / 86_400_000);
  const name = offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : at(date).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
  return `${name} · ${dmy(date)}`;
}

function ChangeRow({ change }: { change: StudentClassChange }) {
  const replaced = [
    change.originalSubjectName !== change.subjectName ? change.originalCode : "",
    change.originalFaculty !== change.faculty ? change.originalFaculty : "",
  ].filter(Boolean).join(" · ");
  const Icon = change.kind === "ADJUSTED" ? ArrowLeftRight : UserRoundCheck;
  return (
    <li className="flex gap-3 p-3 sm:p-4">
      <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border", CHANGE_TONE[change.kind])}>
        <Icon className="h-4 w-4" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Period {change.periodNumber}</span>
            {change.startTime && change.endTime && ` · ${formatTime12h(change.startTime)} - ${formatTime12h(change.endTime)}`}
          </p>
          <ChangeBadge kind={change.kind} />
        </div>
        <p className="mt-1 break-words text-sm font-semibold text-foreground">
          {change.code}
          {change.labBatch && <span className="font-normal text-muted-foreground"> · {change.labBatch}</span>}
        </p>
        {change.subjectName !== change.code && <p className="break-words text-xs text-muted-foreground">{change.subjectName}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 break-words text-xs">
          <span className="font-medium text-foreground">{change.faculty || "Faculty not assigned"}</span>
          {change.room && (
            <span className="inline-flex items-center gap-0.5 text-muted-foreground">
              <MapPin className="h-3 w-3" aria-hidden />
              Room {change.room}
            </span>
          )}
        </p>
        {replaced && <p className="mt-1.5 break-words rounded-md bg-muted/50 px-2 py-1 text-xs text-muted-foreground">In place of {replaced}</p>}
      </div>
    </li>
  );
}

/** The student's substitutions and changed classes for today and the six days after it. Nothing when there are none. */
export function ClassChanges({ changes, today, unavailable }: { changes: StudentClassChange[]; today: string; unavailable?: boolean }) {
  if (unavailable) {
    return (
      <p role="status" className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
        Unable to load class changes. Refresh the page to try again.
      </p>
    );
  }
  if (changes.length === 0) return null;
  const dates = Array.from(new Set(changes.map((c) => c.date)));
  return (
    <section aria-labelledby="class-changes-title">
      <Card className="border shadow-xs">
        <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-3">
          <div className="min-w-0">
            <CardTitle id="class-changes-title" className="text-base font-semibold">Class Changes</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">Substitutes and changed classes in the next 7 days</p>
          </div>
          <Badge variant="outline" className="shrink-0 rounded-md text-xs font-normal">
            {changes.length} {changes.length === 1 ? "Change" : "Changes"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          {dates.map((date) => (
            <div key={date}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{dayHeading(date, today)}</h3>
              <ul className="divide-y divide-border rounded-lg border bg-card">
                {changes.filter((c) => c.date === date).map((c) => <ChangeRow key={c.key} change={c} />)}
              </ul>
            </div>
          ))}
        </CardContent>
      </Card>
    </section>
  );
}
