"use client";

import { use } from "react";
import { SubjectDetailView } from "@/components/academics/SubjectDetailView";

export default function AcademicsSubjectDetailPage({
  params,
}: {
  params: Promise<{ subjectId: string }>;
}) {
  const { subjectId } = use(params);
  return <SubjectDetailView subjectId={subjectId} />;
}
