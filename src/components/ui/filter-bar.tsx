import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * The one filter band (DESIGN.md section 15): `bg-muted` strip above a list or table.
 * Filters wrap onto new lines instead of overflowing; each child is a `FilterField`.
 * `count` is the result line ("12 faculty free"); `loading` dims it and shows the
 * state without blanking the list below.
 */
export function FilterBar({
  children, actions, count, loading, className,
}: {
  children: React.ReactNode;
  /** Apply / Reset buttons, kept at the end of the row. */
  actions?: React.ReactNode;
  count?: React.ReactNode;
  loading?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("space-y-2 rounded-md border bg-muted p-3", className)} aria-busy={loading || undefined}>
      <div className="flex flex-wrap items-end gap-3">
        {children}
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      {(count != null || loading) && (
        <p className="text-xs text-muted-foreground" role="status">
          {loading ? "Loading…" : count}
        </p>
      )}
    </div>
  );
}

/** One labelled filter: label above the control, a stable width, never wider than the row. */
export function FilterField({
  label, children, className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 w-full space-y-1 sm:w-56", className)}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}
