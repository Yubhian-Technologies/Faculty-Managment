"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CaretakerRegistrationPage } from "@/components/hostel/CaretakerRegistrationPage";

function CaretakerNewContent() {
  const sp = useSearchParams();
  const editId = sp.get("id") || undefined;
  return <CaretakerRegistrationPage backHref="/warden/representatives?tab=caretakers" editId={editId} />;
}

export default function WardenNewCaretakerPage() {
  return (
    <Suspense>
      <CaretakerNewContent />
    </Suspense>
  );
}
