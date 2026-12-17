"use client";

import { StaffFeedbackHome } from "@/components/subjectFeedback/StaffFeedbackHome";

// Principal / VP (College Admin too): college feedback rounds, every department's results, the questions.
export default function PrincipalSubjectFeedbackPage() {
  return <StaffFeedbackHome who="LEADER" />;
}
