import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function AdministrationHostelPage() {
  return <HostelSectionPage title="Hostel Overview" mode="admin" sections={["overview", "rooms", "academic"]} />;
}
