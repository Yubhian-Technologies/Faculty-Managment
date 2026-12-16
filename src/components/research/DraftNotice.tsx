"use client";

import { FileClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/utils";
import type { FormDraft } from "@/hooks/useFormDraft";

// Shown at the top of a Research & Innovation form when a saved draft is waiting.
export function DraftNotice({ draft }: { draft: FormDraft }) {
  if (draft.offeredAt === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200">
      <FileClock className="h-4 w-4 shrink-0" />
      <span className="mr-auto">You have a saved draft from {formatDateTime(new Date(draft.offeredAt))}.</span>
      <Button size="sm" onClick={draft.restore}>Restore Draft</Button>
      <Button size="sm" variant="outline" onClick={draft.discard}>Discard</Button>
    </div>
  );
}
