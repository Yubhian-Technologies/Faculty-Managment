import { PageHeader } from "@/components/shared/PageHeader";
import { CollegeIncidentReportsView } from "@/components/hostel/CollegeIncidentReportsView";

export default function HostelIncidentsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Incident Reports" description="Daily hostel incident reports involving students of your college." />
      <CollegeIncidentReportsView />
    </div>
  );
}
