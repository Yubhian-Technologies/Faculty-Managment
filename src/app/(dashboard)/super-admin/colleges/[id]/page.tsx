"use client";

import { Suspense } from "react";
import { CollegeHub } from "@/components/colleges/CollegeHub";

// Super Admin > Colleges > <college>: the college's overview and payment accounts.
export default function CollegePage() {
  return <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}><CollegeHub /></Suspense>;
}
