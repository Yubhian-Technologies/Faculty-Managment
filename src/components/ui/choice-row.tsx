import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * One pickable row in a list of choices (a period, a colleague): title on the first line,
 * details on the second, an optional note on the third. Each line truncates inside the row
 * (`min-w-0`), a selected row shows a check as well as the primary border (DESIGN.md
 * section 9: never colour alone).
 */
export function ChoiceRow({
  title, detail, note, noteTone = "muted", selected, disabled, onClick,
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  note?: React.ReactNode;
  /** "ok" tints the note green (free / available); otherwise muted. */
  noteTone?: "muted" | "ok";
  selected?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left text-sm transition-colors",
        selected ? "border-primary bg-primary/10" : "hover:bg-muted",
        disabled && "cursor-not-allowed opacity-50 hover:bg-transparent",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
        {note && (
          <span className={cn("block text-xs", noteTone === "ok" ? "text-green-800" : "text-muted-foreground")}>{note}</span>
        )}
      </span>
      <Check className={cn("mt-0.5 size-4 shrink-0 text-primary", selected ? "opacity-100" : "opacity-0")} aria-hidden />
    </button>
  );
}
