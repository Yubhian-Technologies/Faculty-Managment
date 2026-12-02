"use client";

import { Suspense } from "react";
import { HodDayReport } from "@/components/hod/dayReport/HodDayReport";

// Principal / VP (and the College Admin at /college-admin/day-report): the HOD Day Report for the whole college.
export default function PrincipalDayReportPage() {
  return <Suspense fallback={null}><HodDayReport collegeWide /></Suspense>;
}
