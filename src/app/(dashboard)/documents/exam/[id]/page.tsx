"use client";
import { use } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ExamCircularViewer } from "@/components/documents/ExamCircularViewer";

export default function ExamCircularPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <div className="space-y-6">
      <PageHeader title="Exam Circular" backHref="/documents" />
      <ExamCircularViewer id={id} />
    </div>
  );
}
