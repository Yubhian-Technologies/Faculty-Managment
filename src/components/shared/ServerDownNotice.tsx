"use client";

import { RefreshCw, ServerCrash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Shown INSTEAD of an empty state ("No classes", "No class linked") when a load failed because the server or the
 * database could not be reached. An empty answer and a failed answer must never look the same: a student who is told
 * "No classes today" during an outage plans their day around a wrong answer.
 */
export function ServerDownNotice({
  what,
  onRetry,
  compact = false,
  className,
}: {
  /** What could not be loaded, lower case, e.g. "your timetable". */
  what: string;
  onRetry?: () => void;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-xl border border-destructive/30 bg-destructive/5 text-center text-destructive",
        compact ? "px-3 py-4" : "p-8",
        className,
      )}
    >
      <ServerCrash className={cn("mx-auto", compact ? "mb-2 h-6 w-6" : "mb-3 h-8 w-8")} aria-hidden />
      <p className="text-sm font-semibold">Server Not Responding</p>
      <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
        Unable to load {what}. The server is not responding right now, so this is not an empty list. Nothing has been removed. Try again in a moment.
      </p>
      {onRetry && (
        <Button type="button" size="sm" variant="outline" className="mt-3" onClick={onRetry}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
