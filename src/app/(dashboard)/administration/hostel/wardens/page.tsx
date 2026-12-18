import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function AdministrationHostelWardensPage() {
  return <HostelSectionPage title="Wardens & Representatives" description="Appoint wardens, manage hostel representatives, and view caretakers, ayahs, and HR meeting reports." mode="admin" sections={["wardens", "reps", "caretakers", "rep-meetings"]} />;
}
