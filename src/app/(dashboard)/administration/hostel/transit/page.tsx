import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function AdministrationTransitRoomsPage() {
  return (
    <HostelSectionPage
      title="Transit & Temporary Rooms"
      description="Monitor parent transit room stays, temporary student room allocations, and fee collections."
      mode="admin"
      section="transit"
    />
  );
}
