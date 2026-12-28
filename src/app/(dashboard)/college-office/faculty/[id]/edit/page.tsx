"use client";

import { useParams } from "next/navigation";
import { FacultyIdentityEditPage } from "@/components/faculty/FacultyIdentityEditPage";

const LIST_PATH = "/college-office/faculty";

export default function EditOfficeFacultyPage() {
  const { id } = useParams<{ id: string }>();
  return <FacultyIdentityEditPage facultyId={id} detailHref={LIST_PATH} listHref={LIST_PATH} />;
}
