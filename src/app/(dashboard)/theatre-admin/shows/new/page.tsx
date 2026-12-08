"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { ShowForm } from "@/components/theatre/ShowForm";

export default function NewShowPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="New Show" description="Set the movie, who it is for and the timing. Students see it once you open it for booking." />
      <Card><CardContent className="p-6"><ShowForm /></CardContent></Card>
    </div>
  );
}
