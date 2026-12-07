"use client";

import { use } from "react";
import { MeetingDetail } from "@/components/meetings/MeetingDetail";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <MeetingDetail id={use(params).id} backHref="/principal/meetings" />;
}
