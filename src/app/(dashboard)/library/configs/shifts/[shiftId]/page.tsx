"use client";

import { useParams } from "next/navigation";
import { ShiftDetail } from "@/components/officeUnits/ShiftDetail";

// One Library shift, opened from its card on Library Configs (a path of its own so the menu keeps Configs lit).
export default function LibraryShiftPage() {
  const { shiftId } = useParams<{ shiftId: string }>();
  return <ShiftDetail unit="Library" shiftId={shiftId} backHref="/library/configs" />;
}
