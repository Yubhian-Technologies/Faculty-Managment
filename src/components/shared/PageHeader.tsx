import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  // A short explanation of the page, shown under the title and description as part of the heading (not in a box).
  note?: string;
  actions?: ReactNode;
  /** Shows a Back button before the title; used when there is no earlier page to return to. */
  backHref?: string;
  /** Shows a Back button that closes a view on this same page (an edit form); wins over `backHref`. */
  onBack?: () => void;
  className?: string;
}

export function PageHeader({ title, description, note, actions, backHref, onBack, className }: PageHeaderProps) {
  return (
    <div className={cn("flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4 mb-6", className)}>
      <div className="flex min-w-0 items-start gap-3 sm:min-w-64 sm:flex-1">
        {onBack ? (
          <Button type="button" variant="outline" size="sm" onClick={onBack} className="shrink-0">
            <ArrowLeft className="mr-1 h-4 w-4" />Back
          </Button>
        ) : backHref && <BackButton fallbackHref={backHref} />}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          {description && (
            <p className="text-sm text-muted-foreground mt-0.5">{description}</p>
          )}
          {note && (
            <p className="mt-2 max-w-3xl border-l-2 border-primary/30 pl-3 text-sm leading-relaxed text-muted-foreground" data-testid="page-note">{note}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 mt-3 sm:mt-0 sm:justify-end">{actions}</div>}
    </div>
  );
}
