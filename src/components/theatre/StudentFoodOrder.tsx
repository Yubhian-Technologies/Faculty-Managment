"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/useToast";
import { api, rupees, apiRetry, isRetryable, newIdempotencyKey } from "@/lib/theatre/client";
import type { TheatreFoodItem, TheatreFoodOrder } from "@/types/theatre";

// Food for the seat on one ticket. Pay at the counter.
export function StudentFoodOrder({ ticketId, seatId, onClose }: { ticketId: string; seatId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const menu = useQuery({ queryKey: ["theatre-menu"], queryFn: () => api<{ items: TheatreFoodItem[] }>("/api/college/student/me/theatre-food") });
  const mine = useQuery({ queryKey: ["theatre-my-orders"], queryFn: () => api<{ orders: TheatreFoodOrder[] }>("/api/college/student/me/theatre-orders"), refetchInterval: 20_000 });
  const [cart, setCart] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  // One id per order intent: a double tap or a retry returns the order already placed, never a second one.
  const keyRef = useRef<string | null>(null);
  const items = menu.data?.items ?? [];
  const total = items.reduce((a, i) => a + i.price * (cart[i.id] ?? 0), 0);
  const change = (id: string, d: number) => { keyRef.current = null; setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(20, (c[id] ?? 0) + d)) })); };

  async function place() {
    setBusy(true);
    keyRef.current ??= newIdempotencyKey();
    try {
      await apiRetry("/api/college/student/me/theatre-orders", "POST", { ticketId, lines: Object.entries(cart).filter(([, q]) => q > 0).map(([itemId, quantity]) => ({ itemId, quantity })) }, { "Idempotency-Key": keyRef.current });
      keyRef.current = null;
      toast({ title: `Order placed for seat ${seatId}.` });
      setCart({});
      qc.invalidateQueries({ queryKey: ["theatre-my-orders"] });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); if (!isRetryable(e)) keyRef.current = null; }
    finally { setBusy(false); }
  }
  async function cancel(id: string) {
    try { await api(`/api/college/student/me/theatre-orders/${id}`, "DELETE"); toast({ title: "Order cancelled." }); qc.invalidateQueries({ queryKey: ["theatre-my-orders"] }); }
    catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  }

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between"><h3 className="font-semibold">Order Food - Seat {seatId}</h3><Button size="sm" variant="ghost" onClick={onClose}>Close</Button></div>
      {menu.isError && <p className="text-sm text-destructive">{(menu.error as Error).message}</p>}
      {items.length === 0 && !menu.isLoading && <p className="text-sm text-muted-foreground">No food items are available right now.</p>}
      <ul className="divide-y">
        {items.map((i) => (
          <li key={i.id} className="flex items-center gap-3 py-2">
            <span className="flex-1">{i.name}</span><span className="text-sm">{rupees(i.price)}</span>
            <Button size="sm" variant="outline" aria-label={`Remove one ${i.name}`} onClick={() => change(i.id, -1)}>-</Button>
            <span className="w-5 text-center text-sm">{cart[i.id] ?? 0}</span>
            <Button size="sm" variant="outline" aria-label={`Add one ${i.name}`} onClick={() => change(i.id, 1)}>+</Button>
          </li>
        ))}
      </ul>
      <Button disabled={busy || total <= 0} onClick={place}>Place Order - {rupees(total)}</Button>
      <p className="text-xs text-muted-foreground">Delivered to your seat. Pay at the counter.</p>
      {(mine.data?.orders ?? []).filter((o) => o.ticketId === ticketId).map((o) => (
        <div key={o.id} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/50 p-2 text-sm">
          <span className="flex-1">{o.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ")}</span><span>{rupees(o.total)}</span><Badge variant="secondary">{o.status}</Badge>
          {o.status === "PLACED" && <Button size="sm" variant="ghost" onClick={() => cancel(o.id)}>Cancel</Button>}
        </div>
      ))}
    </div>
  );
}
