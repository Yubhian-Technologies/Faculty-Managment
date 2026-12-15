"use client";

import { useRouter } from "next/navigation";
import { Bug } from "lucide-react";
import { Button } from "@/components/ui/button";

// Top-bar shortcut shown to every signed-in role: opens the report form with the page the person is on filled in.
export function ReportBugButton() {
  const router = useRouter();
  return (
    <Button variant="ghost" size="icon" title="Report a Problem" aria-label="Report a Problem"
      onClick={() => router.push(`/reports?new=1&url=${encodeURIComponent(window.location.href)}`)}>
      <Bug className="h-5 w-5" />
    </Button>
  );
}
