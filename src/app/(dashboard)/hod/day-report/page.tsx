"use client";

import { Suspense } from "react";
import { HodDayReport } from "@/components/hod/dayReport/HodDayReport";

export default function HodDayReportPage() {
  return <Suspense fallback={null}><HodDayReport /></Suspense>;
}
