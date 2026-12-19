import { HostelSectionPage } from "@/components/hostel/HostelSectionPage";

export default function WardenPage() {
  return <HostelSectionPage title="Hostel Overview" mode="warden" sections={["overview", "rooms", "academic"]} />;
}
