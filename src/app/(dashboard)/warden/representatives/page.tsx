import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function WardenRepresentativesPage() {
  return <HostelSectionPage title="Representatives & Caretakers" description="Manage hostel representatives, caretakers, ayahs, and HR meetings in your assigned blocks." mode="warden" sections={["reps", "caretakers", "rep-meetings"]} />;
}
