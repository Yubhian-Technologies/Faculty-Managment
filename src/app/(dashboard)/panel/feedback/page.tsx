"use client";

import { StaffFeedbackHome } from "@/components/subjectFeedback/StaffFeedbackHome";

// Faculty > Feedback: student feedback on the subjects they teach (interview feedback is under My Interviews).
export default function PanelFeedbackPage() {
  return <StaffFeedbackHome who="FACULTY" />;
}
