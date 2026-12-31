import Link from "next/link";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { POST_STAGES, type PostStatus } from "@/lib/hiring/postStatus";

/**
 * The one header every hiring screen shows for a post: what it is, how far it has got, who it is waiting on and the
 * next action. `children` sit under it (secondary actions, details).
 */
export function PostHeader({
  title,
  meta,
  type,
  status,
  showAction = true,
  children,
}: {
  title: string;
  meta: string;
  type?: string;
  status: PostStatus;
  /** Off on the screen where the action itself is. */
  showAction?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Card>
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">{title}</h2>
            <p className="text-sm text-muted-foreground">{meta}</p>
          </div>
          {type && <Badge variant="outline">{type}</Badge>}
        </div>

        <ol className="grid grid-cols-5 gap-2" aria-label="Hiring stages">
          {POST_STAGES.map((label, i) => {
            const done = i + 1 < status.stage;
            const current = i + 1 === status.stage;
            return (
              <li key={label} aria-current={current ? "step" : undefined} className="min-w-0">
                <div className={cn("h-1 rounded-full", done || current ? "bg-primary" : "bg-muted")} />
                <p className={cn("mt-2 flex items-center gap-1 text-xs", current ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {done && <Check className="hidden size-3 shrink-0 sm:block" aria-label="Done" />}
                  <span className="truncate">{label}</span>
                </p>
              </li>
            );
          })}
        </ol>

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-md bg-muted p-4">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">
              {status.waitingOn === "Nobody" ? "Closed" : <>Waiting on: <span className="font-semibold text-foreground">{status.waitingOn}</span></>}
            </p>
            <p className="text-sm">{status.message}</p>
          </div>
          {showAction && status.action && (
            <Button asChild variant={status.waitingOn === "You" ? "default" : "outline"}>
              <Link href={status.action.href}>{status.action.label}</Link>
            </Button>
          )}
        </div>
      </div>
      {children}
    </Card>
  );
}
