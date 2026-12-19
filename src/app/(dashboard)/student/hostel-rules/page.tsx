import { Suspense } from "react";
import { StudentNoticesAndRulesView } from "@/components/hostel/StudentNoticesAndRulesView";

export default function StudentHostelRulesPage() {
  return (
    <Suspense>
      <StudentNoticesAndRulesView defaultTab="rules" />
    </Suspense>
  );
}
