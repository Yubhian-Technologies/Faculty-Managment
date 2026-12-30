"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A section rename or move that stopped part-way (Section.pendingRename / pendingMove). Nothing is lost: Retry
 * continues from where it stopped.
 */
function PendingNotice({ title, detail, onRetry, retrying, className }: { title: string; detail: string; onRetry?: () => void; retrying?: boolean; className?: string }) {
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
          <p className="font-medium">{title}</p>
          <p>{detail}</p>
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

type Props = { onRetry?: () => void; retrying?: boolean; className?: string };

export function RenamePendingNotice({ to, ...rest }: Props & { to: string }) {
  return <PendingNotice title={`Rename to ${to} not finished.`} detail="Some records still show the old name. Nothing has been lost; choose Retry to finish the rename." {...rest} />;
}

export function MovePendingNotice({ department, ...rest }: Props & { department: string }) {
  return <PendingNotice title={`Move to ${department} not finished.`} detail="Some records have not moved yet. Nothing has been lost; choose Retry to finish the move." {...rest} />;
}
