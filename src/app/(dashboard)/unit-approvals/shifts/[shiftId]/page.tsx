"use client";

import { Suspense } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { ShiftDetail } from "@/components/officeUnits/ShiftDetail";

// One shift of any office unit, opened from its card in the unit settings (Unit Heads and the College Office).
function Shift() {
  const { shiftId } = useParams<{ shiftId: string }>();
  const unit = useSearchParams().get("unit") ?? "";
  return <ShiftDetail unit={unit} shiftId={shiftId} backHref="/unit-approvals?tab=settings" />;
}

export default function UnitShiftPage() {
  return <Suspense><Shift /></Suspense>;
}
