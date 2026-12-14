import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function AdministrationHostelWardensPage() {
  return <HostelSectionPage title="Wardens & Representatives" description="Appoint wardens, assign blocks, and manage hostel representatives." mode="admin" sections={["wardens", "reps"]} />;
}
