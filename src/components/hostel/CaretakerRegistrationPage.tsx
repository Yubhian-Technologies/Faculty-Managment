"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelCaretaker, HostelRoom } from "@/types/hostel";
import { CaretakerRegistrationForm } from "./CaretakersTab";

export function CaretakerRegistrationPage({ backHref, editId }: { backHref: string; editId?: string }) {
  const router = useRouter();
  const qc = useQueryClient();

  const overview = useQuery({
    queryKey: ["hostel", "overview"],
    queryFn: () => api<{ blocks: BlockSummary[] }>("/api/hostel/overview"),
  });
  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", "all"],
    queryFn: () => api<{ rooms: HostelRoom[] }>("/api/hostel/rooms"),
  });
  const caretakersQ = useQuery({
    queryKey: ["hostel", "caretakers", ""],
    enabled: Boolean(editId),
    queryFn: () => api<{ caretakers: HostelCaretaker[] }>("/api/hostel/caretakers"),
  });

  const blocks = overview.data?.blocks ?? [];
  const rooms = roomsQ.data?.rooms ?? [];
  const editTarget = editId ? caretakersQ.data?.caretakers.find((c) => c.id === editId) : undefined;
  const isLoading = overview.isLoading || roomsQ.isLoading || (Boolean(editId) && caretakersQ.isLoading);
  const error = overview.error ?? roomsQ.error ?? caretakersQ.error;

  return (
    <div className="space-y-5">
      <PageHeader
        title={editId ? "Edit Caretaker / Ayah" : "Add Caretaker / Ayah"}
        description="Register caretaker or ayah details and assign blocks, floors, or rooms."
        actions={
          <Button size="sm" variant="outline" asChild>
            <Link href={backHref}>
              <ArrowLeft className="h-4 w-4 mr-1.5" />
              Back to Caretakers
            </Link>
          </Button>
        }
      />

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{error instanceof Error ? error.message : "Unable to load data."}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void overview.refetch();
              void roomsQ.refetch();
              if (editId) void caretakersQ.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      ) : isLoading ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Loading...</div>
      ) : editId && !editTarget ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Caretaker or ayah not found.</div>
      ) : blocks.length === 0 ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No hostel blocks assigned yet.</div>
      ) : (
        <CaretakerRegistrationForm
          key={editTarget?.id ?? "new"}
          blocks={blocks}
          rooms={rooms}
          edit={editTarget}
          onCancel={() => router.push(backHref)}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ["hostel"] });
            router.push(backHref);
          }}
        />
      )}
    </div>
  );
}
