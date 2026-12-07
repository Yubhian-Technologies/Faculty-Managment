"use client";

import { CollegePicker, useFeeCollege } from "@/components/fees/CollegePicker";
import { EventRequestsWorkspace } from "@/components/eventRequests/EventRequestsWorkspace";

// Accounts works across its location, so it picks the college first (the same picker as Fees and Payments).
export default function Page() {
  const { colleges, collegeId, setCollegeId } = useFeeCollege();
  return (
    <div className="space-y-6">
      <CollegePicker colleges={colleges} collegeId={collegeId} onChange={setCollegeId} />
      {collegeId && (
        <EventRequestsWorkspace key={collegeId} mode="approver" collegeId={collegeId} title="Event Requests" description="Faculty requests for internal and external events that the HOD and Principal have approved, waiting for your final decision." />
      )}
    </div>
  );
}
