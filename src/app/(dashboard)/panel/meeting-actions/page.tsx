"use client";

import { MyActions } from "@/components/meetings/MyActions";

export default function Page() {
  return <MyActions meetingHref={(id) => `/panel/meetings/${id}`} />;
}
