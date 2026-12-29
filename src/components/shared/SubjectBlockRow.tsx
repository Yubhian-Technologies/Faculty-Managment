import { cn } from "@/lib/utils";

/** The Theory / Practical / Co-Curricular heading band inside a subject table, as on the Subjects Matrix. */
export function SubjectBlockRow({ label, colSpan, className }: { label: string; colSpan: number; className?: string }) {
  return (
    <tr>
      <th colSpan={colSpan} scope="colgroup" className={cn("border-y bg-muted/40 px-3 py-2 text-left text-sm font-semibold", className)}>
        {label}
      </th>
    </tr>
  );
}
