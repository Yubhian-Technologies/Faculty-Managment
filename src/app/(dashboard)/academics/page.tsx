"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, ArrowRight, BookOpenCheck, CalendarDays, CalendarRange, CheckCircle2,
  FileSpreadsheet, Info, Library, MessageSquare, ShieldCheck, type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthStore } from "@/store/authStore";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { ROLE_LABELS } from "@/types";
import type { HealthIssue, HealthSeverity } from "@/lib/subjects/health";

const TASKS: { href: string; icon: LucideIcon; title: string; description: string }[] = [
  { href: "/academics/course-structure", icon: Library, title: "Curriculum", description: "Add subjects for a regulation, assign them to semesters and store the syllabus." },
  { href: "/academics/subjects-matrix", icon: FileSpreadsheet, title: "Subjects Matrix", description: "Compare every department's subjects by year and semester." },
  { href: "/academics/syllabus-approvals", icon: BookOpenCheck, title: "Syllabus Approvals", description: "Review and freeze the syllabus each HOD prepared." },
  { href: "/academics/feedback-questions", icon: MessageSquare, title: "Feedback Questions", description: "Set the questions students answer about their faculty." },
  { href: "/academics/timetable-view", icon: CalendarRange, title: "Timetable View", description: "See the timetable of any section." },
  { href: "/academics/holidays", icon: CalendarDays, title: "List of Holidays", description: "Add or import the college's holidays." },
];

const SEVERITY: Record<HealthSeverity, { label: string; badge: "rejected" | "pending" | "in_progress"; icon: LucideIcon }> = {
  error: { label: "Error", badge: "rejected", icon: AlertTriangle },
  warning: { label: "Warning", badge: "pending", icon: AlertTriangle },
  info: { label: "Info", badge: "in_progress", icon: Info },
};

const CHECKS = ["Duplicate subject codes or names", "Courses with no regulation", "Years with no semesters", "Semester subjects that differ from their master"];
const CHECK_FAILED = "Unable to check the curriculum. Try again.";

export default function AcademicsDashboard() {
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const { hiddenItems, loading: menuLoading } = useNavVisibility();
  // undefined = loading, null = unavailable.
  const [courseCount, setCourseCount] = useState<number | null | undefined>(undefined);

  const [issues, setIssues] = useState<HealthIssue[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");

  useEffect(() => {
    // A count aggregate on the server, not the whole course list.
    fetch("/api/college/academics/overview")
      .then((r) => r.json() as Promise<{ activeCourses?: number }>)
      .then((d) => setCourseCount(typeof d.activeCourses === "number" ? d.activeCourses : null))
      .catch(() => setCourseCount(null));
  }, []);

  async function runCheck() {
    setChecking(true);
    setCheckError("");
    try {
      const res = await fetch("/api/college/academics/overview?check=1");
      const body = (await res.json()) as { issues?: HealthIssue[] };
      if (!res.ok || !body.issues) throw new Error(CHECK_FAILED);
      setIssues(body.issues);
    } catch {
      setCheckError(CHECK_FAILED);
    } finally {
      setChecking(false);
    }
  }

  const tasks = TASKS.filter((t) => !hiddenItems.includes(t.href));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground break-words">
            Hello, {user ? nameFor("dashboardName", { uid: user.uid }, user.name) : "there"}
          </h1>
          <p className="text-sm text-muted-foreground">{ROLE_LABELS.ACADEMICS}</p>
        </div>
        {courseCount !== null && (
          <Card className="shrink-0 px-4 py-3 sm:min-w-48">
            <p className="text-xs text-muted-foreground">Active Courses</p>
            {courseCount === undefined
              ? <div className="mt-1 h-8 w-12 animate-shimmer rounded-md bg-muted" />
              : <p className="text-2xl font-semibold tabular-nums">{courseCount}</p>}
          </Card>
        )}
      </div>

      <section aria-labelledby="tasks-heading" aria-busy={menuLoading} className="space-y-3">
        <h2 id="tasks-heading" className="text-lg font-semibold tracking-tight">Your Main Tasks</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {menuLoading
            ? TASKS.map((t) => <div key={t.href} className="h-36 animate-shimmer rounded-xl border bg-muted" />)
            : tasks.map((task) => (
              <Link key={task.href} href={task.href} className="group min-w-0 rounded-xl">
                <Card className="flex h-full items-start gap-4 p-4 transition-colors group-hover:border-foreground/20">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <task.icon className="size-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-medium">{task.title}</span>
                    <span className="block text-sm text-muted-foreground">{task.description}</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
                </Card>
              </Link>
            ))}
        </div>
      </section>

      <Card>
        <CardHeader className="flex flex-col gap-4 space-y-0 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <CardTitle>Data Check</CardTitle>
            <CardDescription>Reads your curriculum once, only when you run it.</CardDescription>
          </div>
          <Button variant="outline" className="w-full shrink-0 gap-2 sm:w-auto" onClick={() => void runCheck()} loading={checking}>
            <ShieldCheck className="size-4" aria-hidden="true" />
            {issues ? "Check Again" : "Run Check"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {checkError && <p className="text-sm text-destructive" role="alert">{checkError}</p>}
          {!issues && (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CHECKS.map((c) => (
                <li key={c} className="flex min-w-0 items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm">
                  <CheckCircle2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0">{c}</span>
                </li>
              ))}
            </ul>
          )}
          {issues && issues.length === 0 && (
            <p className="flex items-center gap-2 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              Nothing to fix. The curriculum is consistent.
            </p>
          )}
          {issues?.map((issue) => {
            const severity = SEVERITY[issue.severity];
            return (
              <details key={issue.code} className="rounded-md border p-3 text-sm" open={issue.severity === "error"}>
                <summary className="flex cursor-pointer items-start gap-2 font-medium">
                  <Badge variant={severity.badge} className="shrink-0 gap-1">
                    <severity.icon className="size-3" aria-hidden="true" />
                    {severity.label}
                  </Badge>
                  <span className="min-w-0 flex-1">{issue.title}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{issue.count}</span>
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-6 text-xs text-muted-foreground">
                  {issue.items.map((it) => <li key={it}>{it}</li>)}
                  {issue.count > issue.items.length && <li>…and {issue.count - issue.items.length} more</li>}
                </ul>
              </details>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
