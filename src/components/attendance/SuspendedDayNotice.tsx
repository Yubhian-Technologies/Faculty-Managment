"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { SUSPENDED_MODE_LABELS, suspendedReasonText, type PersonDay } from "@/lib/attendance/suspendedDay";

/** On the self check-in screens: today's class-work-suspended rule, when this person is listed for it. */
export function SuspendedDayNotice() {
  const [day, setDay] = useState<PersonDay | null>(null);

  useEffect(() => {
    fetch("/api/college/attendance/today-status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ suspendedDay?: PersonDay } | null>)
      .then((d) => setDay(d?.suspendedDay ?? null))
      .catch(() => { /* the notice just stays hidden */ });
  }, []);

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
