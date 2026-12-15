import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function WardenRepresentativesPage() {
  return <HostelSectionPage title="Representatives & Caretakers" description="Manage hostel representatives, caretakers, and ayahs in your assigned blocks." mode="warden" sections={["reps", "caretakers"]} />;
}
