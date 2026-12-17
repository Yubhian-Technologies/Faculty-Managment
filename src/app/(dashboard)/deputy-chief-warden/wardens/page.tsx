import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function DcwWardensPage() {
  return <HostelSectionPage title="Wardens & Representatives" description="Appoint wardens, manage hostel representatives, and view caretakers & ayahs." mode="dcw" sections={["wardens", "reps", "caretakers"]} />;
}
