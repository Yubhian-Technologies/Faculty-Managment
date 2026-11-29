"use client";

import { ResultsAnalysisView } from "@/components/exams/ResultsAnalysisView";

// The HOD's own departments only - the API limits the classes and branches.
export default function HodResultsAnalysisPage() {
  return <ResultsAnalysisView title="Result Analysis" description="Analyse published semester results through pass percentages, SGPA, subject-wise performance, top-performing students, and backlog statistics." />;
}
