// The progress line of every bulk import. A bar with a count once rows are confirmed saved; while a single request
// carries the whole file there is nothing to count, so it only says the import is running.
export function ImportProgress({ done = 0, total }: { done?: number; total: number }) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div role="status" className="space-y-1">
      <p className="text-sm text-muted-foreground">
        {done > 0 ? `Imported ${done} of ${total} rows.` : `Importing ${total} row${total === 1 ? "" : "s"}.`} Keep this page open.
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={`h-full bg-primary transition-all ${done > 0 ? "" : "animate-pulse"}`} style={{ width: done > 0 ? `${percent}%` : "100%" }} />
      </div>
    </div>
  );
}
