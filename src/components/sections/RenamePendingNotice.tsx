"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A section rename that stopped part-way (Section.pendingRename, lib/sections/sectionRename.ts). Nothing is lost:
 * Retry sends the same name again and the rename continues from where it stopped.
 */
export function RenamePendingNotice({ to, onRetry, retrying, className }: { to: string; onRetry?: () => void; retrying?: boolean; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col gap-3 rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div>
          <p className="font-medium">Rename to {to} not finished.</p>
          <p>Some records still show the old name. Nothing has been lost; choose Retry to finish the rename.</p>
        </div>
      </div>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" onClick={onRetry} loading={retrying}>
          Retry
        </Button>
      )}
    </div>
  );
}
