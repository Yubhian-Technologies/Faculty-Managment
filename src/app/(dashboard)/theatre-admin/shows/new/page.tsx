"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/theatre/client";
import type { TheatreShow } from "@/types/theatre";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { ShowForm } from "@/components/theatre/ShowForm";

function NewShow() {
  const from = useSearchParams().get("from");
  const q = useQuery({ queryKey: ["theatre-show", from], queryFn: () => api<{ show: TheatreShow }>(`/api/college/theatre/shows/${from}`), enabled: !!from });
  if (from && q.isLoading) return <p className="text-sm text-muted-foreground">Loading show...</p>;
  return (
    <div className="space-y-6">
      <PageHeader title="New Show" description={q.data ? "Copied from an earlier show. Set the new date and time. Students see it once you open it for booking." : "Set the movie, who it is for and the timing. Students see it once you open it for booking."} />
      <Card><CardContent className="p-6"><ShowForm copyOf={q.data?.show} /></CardContent></Card>
    </div>
  );
}

export default function NewShowPage() {
  return <Suspense fallback={null}><NewShow /></Suspense>;
}
