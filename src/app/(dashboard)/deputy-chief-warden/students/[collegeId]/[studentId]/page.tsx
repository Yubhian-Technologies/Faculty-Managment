"use client";

import { useParams } from "next/navigation";
import { HostelStudentDetailsView } from "@/components/hostel/HostelStudentDetailsView";

export default function DeputyChiefWardenStudentDetailsPage() {
  const { collegeId, studentId } = useParams<{ collegeId: string; studentId: string }>();
  return <HostelStudentDetailsView collegeId={collegeId} studentId={studentId} backHref="/deputy-chief-warden/allotments" />;
}
