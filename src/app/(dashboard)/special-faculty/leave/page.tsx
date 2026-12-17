"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CalendarClock } from "lucide-react";

export default function SpecialFacultyLeavePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">My Leave</h1>
        <p className="text-sm text-slate-600">Coordinate leave requests with College Administration.</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="h-5 w-5 text-sky-600" />
            Leave Information
          </CardTitle>
          <CardDescription>
            Contact your College Admin / Principal office for Special Faculty leave updates while attending inter-college events.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-sm text-slate-600">
          Your daily Check-In and Check-Out logs are available under <strong>My Attendance</strong>.
        </CardContent>
      </Card>
    </div>
  );
}

