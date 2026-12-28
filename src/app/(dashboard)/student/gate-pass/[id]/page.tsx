"use client";

import { use } from "react";
import { PassView } from "@/components/gatePasses/PassView";
import { PageHeader } from "@/components/shared/PageHeader";

// The pass the student shows at the gate. The header sits outside PassView so Back is there while loading, on an error and after a cancel too.
export default function StudentGatePassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <div className="mx-auto w-full max-w-md">
      <PageHeader title="Gate Pass" backHref="/student/gate-pass" />
      <PassView id={id} />
    </div>
  );
}
