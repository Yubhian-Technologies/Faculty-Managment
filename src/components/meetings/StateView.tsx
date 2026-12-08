import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// One look for every state of the meeting screens (empty, waiting, done, error): an unDraw picture, a title, a line of
// help and an optional button. Pictures are unDraw illustrations (free to use) served from their CDN.

export type Picture =
  | "no-meetings" | "waiting" | "new-time" | "plan-team" | "planned" | "running" | "done" | "todo" | "history" | "void" | "error" | "pick";

const CDN = "https://cdn.undraw.co";
const SRC: Record<Picture, string> = {
  "no-meetings": "illustration/events-calendar_sudy", waiting: "illustrations/waiting-for-you_xhp2", "new-time": "illustration/schedule_ry1w",
  "plan-team": "illustration/team_mmq0", planned: "illustration/online-calendar_iz1q", running: "illustration/task-progress_tukr",
  done: "illustration/completed-task_fmui", todo: "illustration/to-do-list_o3jf", history: "illustrations/no-data_ig65",
  void: "illustration/the-void_i26b", error: "illustration/server-error_syuz", pick: "illustrations/meeting_dunc",
};

export function StateView({ picture, title, description, action, compact, className }: {
  picture: Picture; title: string; description?: string; action?: ReactNode; compact?: boolean; className?: string;
}) {
  return (
    <div role="status" className={cn("flex flex-col items-center rounded-2xl border border-dashed bg-card/60 text-center", compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-10", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- external unDraw SVG */}
      <img src={`${CDN}/${SRC[picture]}.svg`} alt="" loading="lazy" className={cn("w-auto max-w-full", compact ? "h-28" : "h-40 sm:h-48")} />
      <h3 className="text-base font-semibold">{title}</h3>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-[74px] animate-pulse rounded-xl border bg-muted/40" />)}
    </div>
  );
}
