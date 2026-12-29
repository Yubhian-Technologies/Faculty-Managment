// A titled, counted block of waiting work. Put these ABOVE a list that can grow without
// limit, so work below it is never buried.
export function CountedSection({ title, count, description, children }: {
  title: string;
  count: number;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-sm font-semibold">{title} <span className="tabular-nums text-muted-foreground">({count})</span></h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
