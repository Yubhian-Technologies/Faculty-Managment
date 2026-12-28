import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A list row with a text side and a control side (DESIGN.md section 7). One column on a
 * phone; from `sm` the text takes the remaining width and the control a fixed share, so
 * both sides always fill the card - no one-sided gap, and `min-w-0` lets long text
 * truncate or wrap instead of pushing the control out.
 */
export function FormRow({
  leading, control, className,
}: {
  leading: React.ReactNode;
  control: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-1 gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] sm:items-start", className)}>
      <div className="min-w-0">{leading}</div>
      <div className="min-w-0 space-y-1">{control}</div>
    </div>
  );
}
