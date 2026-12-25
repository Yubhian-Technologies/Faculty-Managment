"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { AlertCircle, ArrowRight, CircleCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

// "Needs Your Attention": one full-width card at the top of the faculty, HOD and Principal dashboards. It lists only what
// is waiting on the person right now (Work Adjustments, Leave Approvals, Assignment Requests, ...) and says so plainly
// when nothing is. Each dashboard decides WHICH things to offer; this only draws them - every item is a tile of its own
// (the same look as the Pending Actions tiles) and the whole tile opens the page.
//   - { title, sub, count }  a counted item: the number in a box, a title and a line under it
//   - { text }               a free-form line (attendance not marked, Mid papers ...), shown with an alert icon
export interface AttentionItem {
  key: string;
  tone: "red" | "amber" | "blue";
  href: string;
  /** Shown as a hint on the tile (the tile itself is the link). */
  action: string;
  title?: string;
  sub?: ReactNode;
  count?: number;
  text?: ReactNode;
}

const BOX = {
  red: "bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300",
  amber: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  blue: "bg-primary/10 text-primary",
} as const;

export function NeedsAttentionCard({ items, className = "" }: { items: AttentionItem[]; className?: string }) {
  return (
    <Card className={`rounded-2xl ${className}`}>
      <CardContent className="p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><AlertCircle className="h-4 w-4 text-amber-600" />Needs Your Attention</h2>
        {items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-3 text-sm text-muted-foreground">
            <CircleCheck className="h-5 w-5 text-emerald-500" />No pending actions. You are all up to date.
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map((a) => (
              <li key={a.key}>
                <Link href={a.href} title={a.action} className="group flex h-full items-center gap-3 rounded-2xl border bg-card p-3.5 shadow-sm transition hover:border-primary hover:shadow-md">
                  <span className={`grid h-10 min-w-10 shrink-0 place-items-center rounded-xl px-2 text-base font-bold tabular-nums ${BOX[a.tone]}`}>
                    {a.count != null ? a.count : <AlertCircle className="h-5 w-5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    {a.title ? (
                      <>
                        <span className="block text-sm font-semibold">{a.title}</span>
                        {a.sub && <span className="block text-xs text-muted-foreground">{a.sub}</span>}
                      </>
                    ) : (
                      <span className="block text-sm">{a.text}</span>
                    )}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition group-hover:text-primary" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

