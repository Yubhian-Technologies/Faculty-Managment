import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function DcwWardensPage() {
  return <HostelSectionPage title="Wardens & Representatives" description="Appoint wardens, manage hostel representatives, caretakers, ayahs, and HR meetings." mode="dcw" sections={["wardens", "reps", "caretakers", "rep-meetings"]} />;
}
