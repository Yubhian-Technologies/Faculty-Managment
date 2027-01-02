import { Button } from "@/components/ui/button";
import { EmptyState } from "./EmptyState";

/** A screen (or section) that could not load: what failed, and one way to try again. */
export function ErrorState({ title, onRetry, className }: { title: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={className}>
      <EmptyState art="error" title={title} description="Check your connection, then try again." action={<Button variant="outline" size="sm" onClick={onRetry}>Try Again</Button>} />
    </div>
  );
}
