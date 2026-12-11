"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { QuestionSetEditor } from "@/components/subjectFeedback/QuestionSetEditor";

// Academics (Dean): the college's student feedback questions.
export default function AcademicsFeedbackQuestionsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Feedback Questions" description="The questions students rate (1 to 5) for every subject and faculty member." />
      <QuestionSetEditor />
    </div>
  );
}
