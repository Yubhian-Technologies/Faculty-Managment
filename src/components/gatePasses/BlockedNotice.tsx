import Link from "next/link";
import { CalendarOff, CircleAlert, Clock, type LucideIcon } from "lucide-react";
import { EmptyState } from "@/components/shared/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { GatePassBlocker, GatePassBlockerCode } from "@/lib/gatePasses/types";

const ICON: Record<GatePassBlockerCode, LucideIcon> = {
  NO_CLASS_DAY: CalendarOff, AFTER_HOURS: Clock, ALREADY_REQUESTED: CircleAlert, NOT_LINKED: CircleAlert, NO_APPROVER: CircleAlert, NO_TIMING: CircleAlert,
};

/** Shown in place of the request form when a gate pass can't be raised: the reason, in words. */
export function BlockedNotice({ blocker }: { blocker: GatePassBlocker }) {
  const Icon = ICON[blocker.code];
  return (
    <Card role="status">
      <EmptyState className="py-12 [&_p]:max-w-md" icon={<Icon className="size-5" />} title={blocker.title} description={blocker.message}
        action={blocker.passId && <Button asChild variant="outline"><Link href={`/student/gate-pass/${blocker.passId}`}>View Your Pass</Link></Button>} />
    </Card>
  );
}
