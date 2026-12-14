import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function AdministrationHostelPage() {
  return <HostelSectionPage title="Hostel Overview" description="Overview of hostel blocks, floors, and rooms across the campus." mode="admin" sections={["overview", "rooms"]} />;
}
