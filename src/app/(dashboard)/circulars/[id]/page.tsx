import { redirect } from "next/navigation";

// Old circular links (saved notifications) land on the new viewer.
export default async function OldCircularPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/documents/${id}`);
}
