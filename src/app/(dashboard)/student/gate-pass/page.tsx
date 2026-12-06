"use client";

import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/shared/PageHeader";
import { MyPasses } from "@/components/gatePasses/MyPasses";
import { RequestForm } from "@/components/gatePasses/RequestForm";

// Student > Gate Pass: raise an out-permission request (Day Scholars) and see earlier ones.
export default function StudentGatePassPage() {
  const router = useRouter();
  return (
    <div className="space-y-6">
      <PageHeader title="Gate Pass" description="Permission to leave college during working hours" />
      <RequestForm onRaised={(id) => router.push(`/student/gate-pass/${id}`)} />
      <MyPasses />
    </div>
  );
}
