"use client";

import { EventRequestsWorkspace } from "@/components/eventRequests/EventRequestsWorkspace";

export default function Page() {
  return <EventRequestsWorkspace mode="approver" title="Event Requests" description="Faculty requests to attend or run internal and external events, waiting for your decision." />;
}
