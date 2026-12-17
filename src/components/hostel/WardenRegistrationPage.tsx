"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import { WardenRegistrationForm } from "./HostelConsole";

export function WardenRegistrationPage({ backHref }: { backHref: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const overview = useQuery({
    queryKey: ["hostel", "overview"],
    queryFn: () => api<{ blocks: BlockSummary[] }>("/api/hostel/overview"),
  });

  const blocks = overview.data?.blocks ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Appoint Warden"
        description="Create a warden login account and assign hostel blocks."
        actions={
          <Button size="sm" variant="outline" asChild>
            <Link href={backHref}>
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Back to Wardens
            </Link>
          </Button>
        }
      />

      {overview.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{overview.error instanceof Error ? overview.error.message : "Unable to load hostel blocks."}</span>
          <Button size="sm" variant="outline" onClick={() => overview.refetch()}>Retry</Button>
        </div>
      ) : overview.isLoading ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Loading hostel blocks...</div>
      ) : (
        <WardenRegistrationForm
          blocks={blocks}
          onCancel={() => router.push(backHref)}
          onSuccess={() => {
            void qc.invalidateQueries({ queryKey: ["hostel"] });
            router.push(backHref);
          }}
        />
      )}
    </div>
  );
}
