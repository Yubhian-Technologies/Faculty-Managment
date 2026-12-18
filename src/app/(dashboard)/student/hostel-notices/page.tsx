import { Suspense } from "react";
import { StudentNoticesAndRulesView } from "@/components/hostel/StudentNoticesAndRulesView";

export default function StudentHostelNoticesPage() {
  return (
    <Suspense>
      <StudentNoticesAndRulesView defaultTab="notices" />
    </Suspense>
  );
}
