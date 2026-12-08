"use client";

import { Suspense, use } from "react";
import { useSearchParams } from "next/navigation";
import { MeetingDetail } from "@/components/meetings/MeetingDetail";
import { managementMeetingsApi } from "@/lib/meetings/client";

function View({ id }: { id: string }) {
  const collegeId = useSearchParams().get("collegeId") ?? "";
  return <MeetingDetail id={id} backHref="/management/meetings" loader={(mid) => managementMeetingsApi.detail(collegeId, mid)} />;
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <Suspense><View id={use(params).id} /></Suspense>;
}
