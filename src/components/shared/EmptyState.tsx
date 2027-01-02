import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Illustration, type ArtName } from "./Illustration";

interface EmptyStateProps {
  /** An unDraw illustration; shown instead of `icon`. */
  art?: ArtName;
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({ art, icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-4 text-center", art ? "py-12" : "py-16", className)}>
      {art && <Illustration name={art} className="mb-6" />}
      {!art && icon && (
        <div className="mb-4 rounded-full bg-muted p-4 text-muted-foreground">
          {icon}
        </div>
      )}
      <h2 className="text-lg font-semibold text-foreground mb-1">{title}</h2>
      {description && (
        <p className="text-sm text-muted-foreground max-w-xs mb-4">{description}</p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
