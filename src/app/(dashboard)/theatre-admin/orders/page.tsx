"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { api, fmtWhen, rupees } from "@/lib/theatre/client";
import { useDialogs } from "@/components/theatre/useDialogs";
import type { FoodOrderStatus, TheatreFoodOrder } from "@/types/theatre";

export default function FoodOrdersPage() {
  const qc = useQueryClient();
  const { confirm, dialogs } = useDialogs();
  const q = useQuery({ queryKey: ["theatre-orders"], queryFn: () => api<{ orders: (TheatreFoodOrder & { deliverBlocked?: string })[] }>("/api/college/theatre/food-orders"), refetchInterval: 15_000 });
  const set = async (id: string, status: FoodOrderStatus) => {
    try { await api(`/api/college/theatre/food-orders/${id}`, "PATCH", { status }); qc.invalidateQueries({ queryKey: ["theatre-orders"] }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  };
  const orders = q.data?.orders ?? [];
  const open = orders.filter((o) => o.status === "PLACED" || o.status === "PREPARING");
  return (
    <div className="space-y-6">
      {dialogs}
      <PageHeader title="Food Orders" description="Orders by seat. Refreshes every 15 seconds." />
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      <h2 className="font-semibold">To Deliver ({open.length})</h2>
      {open.length === 0 && <p className="text-sm text-muted-foreground">No orders waiting.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[...open].sort((a, b) => a.createdAtMs - b.createdAtMs).map((o) => (
          <Card key={o.id}><CardContent className="space-y-2 p-4">
            <div className="flex items-center justify-between"><span className="text-2xl font-bold">{o.seatId}</span><Badge variant={o.status === "PLACED" ? "default" : "secondary"}>{o.status}</Badge></div>
            <p className="text-sm">{o.studentName}</p>
            <ul className="text-sm">{o.lines.map((l) => <li key={l.itemId}>{l.quantity} x {l.name}</li>)}</ul>
            <p className="text-sm font-medium">Collect {rupees(o.total)} - {fmtWhen(o.createdAtMs)}</p>
            {o.deliverBlocked && <p className="rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">{o.deliverBlocked}</p>}
            <div className="flex gap-2">
              {o.status === "PLACED" && <Button size="sm" variant="outline" onClick={() => set(o.id, "PREPARING")}>Preparing</Button>}
              <Button size="sm" disabled={!!o.deliverBlocked} title={o.deliverBlocked || undefined} onClick={() => set(o.id, "DELIVERED")}>Delivered</Button>
              <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "Cancel this order?", description: `${o.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ")} for seat ${o.seatId}.`, confirmLabel: "Cancel Order", destructive: true })) set(o.id, "CANCELLED"); }}>Cancel</Button>
            </div>
          </CardContent></Card>
        ))}
      </div>
      <h2 className="font-semibold">Done</h2>
      <Card><CardContent className="divide-y p-0">
        {orders.filter((o) => o.status === "DELIVERED" || o.status === "CANCELLED").slice(0, 50).map((o) => (
          <div key={o.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <span className="w-12 font-semibold">{o.seatId}</span><span className="flex-1">{o.studentName} - {o.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ")}</span>
            <span>{rupees(o.total)}</span><Badge variant="secondary">{o.status}</Badge>
          </div>
        ))}
      </CardContent></Card>
    </div>
  );
}
