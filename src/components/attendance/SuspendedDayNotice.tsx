"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { SUSPENDED_MODE_LABELS, suspendedReasonText, type PersonDay } from "@/lib/attendance/suspendedDay";

/** On the self check-in screens: today is class-work suspended - no Late, check out at any time (everyone of the
 *  college) - and this person's Must / May Come rule when they are listed. */
export function SuspendedDayNotice() {
  const [day, setDay] = useState<PersonDay | null>(null);
  const [general, setGeneral] = useState<{ reason: string } | null>(null);

  useEffect(() => {
    fetch("/api/college/attendance/today-status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ suspendedDay?: PersonDay; classworkSuspended?: { reason: string } } | null>)
      .then((d) => { setDay(d?.suspendedDay ?? null); setGeneral(d?.classworkSuspended ?? null); })
      .catch(() => { /* the notice just stays hidden */ });
  }, []);

  if (!day && general) {
    return (
      <Card>
        <CardContent className="p-4 text-sm">
          <p className="font-medium">{suspendedReasonText(general.reason)}</p>
          <p className="text-muted-foreground">You are not marked Late today, and you may check out at any time.</p>
        </CardContent>
      </Card>
    );
  }
  if (!day) return null;
  return (
    <Card>
      <CardContent className="p-4 text-sm">
        <p className="font-medium">{suspendedReasonText(day.reason)} ({SUSPENDED_MODE_LABELS[day.mode]})</p>
        <p className="text-muted-foreground">
          {day.mode === "MUST"
            ? "Check in and check out today, at any time. You are not marked Late."
            : "You may check in and check out today at any time. It is not required."}
        </p>
      </CardContent>
    </Card>
  );
}
