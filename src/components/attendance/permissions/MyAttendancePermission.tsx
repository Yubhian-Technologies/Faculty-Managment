"use client";

import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { dmy } from "@/lib/utils";
import { weekdaysLabel, type AttendancePermission } from "@/lib/attendance/attendancePermission";

// The person's own Attendance Permissions (given on Faculty Attendance > Permissions), on their Attendance page.
export function MyAttendancePermission() {
  const [list, setList] = useState<AttendancePermission[]>([]);
  useEffect(() => {
    fetch("/api/college/attendance/permissions?mine=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ permissions?: AttendancePermission[] } | null>)
      .then((d) => setList(d?.permissions ?? []))
      .catch(() => undefined);
  }, []);
  if (list.length === 0) return null;
  return (
    <Card>
      <CardContent className="space-y-1.5 p-4 text-sm">
        <p className="flex items-center gap-1.5 font-medium"><Clock3 className="h-4 w-4" />Your Attendance Permission</p>
        {list.map((p) => (
          <p key={p.id} className="text-muted-foreground">
            {[p.checkInBy ? `Check in by ${p.checkInBy}` : "", p.checkOutFrom ? `check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(", ")}
            {" · "}{weekdaysLabel(p.weekdays)}, {dmy(p.from)} to {dmy(p.to)} · given by {p.grantedByName}.
            {p.checkInBy ? ` Checking in after ${p.checkInBy} is still Late.` : ""}
            {p.checkOutFrom ? " Classes after your check-out time must still be adjusted." : ""}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}
