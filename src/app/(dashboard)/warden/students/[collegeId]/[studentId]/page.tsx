"use client";

import { useParams } from "next/navigation";
import { HostelStudentDetailsView } from "@/components/hostel/HostelStudentDetailsView";

export default function WardenStudentDetailsPage() {
  const { collegeId, studentId } = useParams<{ collegeId: string; studentId: string }>();
  return <HostelStudentDetailsView collegeId={collegeId} studentId={studentId} backHref="/warden/allotments" />;
}
