"use client";

import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

// A day off (holiday or Sunday): attendance is not required, but a person who comes to college anyway gives a reason and
// checks in - the day is recorded as an Extra Day Worked (lib/attendance/holidayWork.ts). The reason travels to the
// check-in dialog as `holidayReason`.
export function HolidayCheckInPanel({ dayOffName, reason, onReasonChange, onCheckIn }: {
  dayOffName: string;
  reason: string;
  onReasonChange: (v: string) => void;
  onCheckIn: () => void;
}) {
  return (
    <div className="w-full space-y-3">
      <p className="text-sm text-muted-foreground">
        {dayOffName === "Sunday" ? "Today is Sunday." : `Today is a holiday — ${dayOffName}.`} Attendance is not required. If you are coming to college anyway, enter the reason and check in; the day is recorded as an Extra Day Worked.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <Label htmlFor="holiday-reason">Reason for Coming to College</Label>
          <Textarea id="holiday-reason" rows={2} maxLength={300} placeholder="lab work, exam duty, project review..." value={reason} onChange={(e) => onReasonChange(e.target.value)} />
        </div>
        <Button onClick={onCheckIn} disabled={reason.trim().length < 3}>
          <LogIn className="h-4 w-4 mr-1.5" /> Check In
        </Button>
      </div>
    </div>
  );
}
