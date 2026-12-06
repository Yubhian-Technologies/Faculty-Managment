"use client";

import { use } from "react";
import { PassView } from "@/components/gatePasses/PassView";

// The pass the student shows at the gate.
export default function StudentGatePassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <PassView id={id} />;
}
