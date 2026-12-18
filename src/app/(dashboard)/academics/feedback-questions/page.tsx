"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { QuestionSetEditor } from "@/components/subjectFeedback/QuestionSetEditor";

// Academics (Dean): the college's student feedback questions.
export default function AcademicsFeedbackQuestionsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Feedback Questions" description="Students rate every question from 1 to 5 for each subject, and may add a comment." />
      <QuestionSetEditor />
    </div>
  );
}
