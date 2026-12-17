"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Minus, Plus, UtensilsCrossed } from "lucide-react";
import { toast } from "@/hooks/useToast";
import { FoodThumb } from "@/components/theatre/FoodThumb";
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

  const mineHere = (mine.data?.orders ?? []).filter((o) => o.ticketId === ticketId);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full flex max-h-[90vh] max-w-md flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="space-y-1 border-b bg-gradient-to-b from-primary/5 to-transparent px-5 pb-4 pt-5 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><UtensilsCrossed className="h-4 w-4" /></span>Order Food</DialogTitle>
          <DialogDescription>Delivered to seat <strong className="text-foreground">{seatId}</strong>.</DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {menu.isError && <p className="text-sm text-destructive">{(menu.error as Error).message}</p>}
          {menu.isLoading && <p className="text-sm text-muted-foreground">Loading the menu...</p>}
          {items.length === 0 && !menu.isLoading && <p className="py-6 text-center text-sm text-muted-foreground">No food items are available right now.</p>}
          <ul className="space-y-2">
            {items.map((i) => {
              const q = cart[i.id] ?? 0;
              return (
                <li key={i.id} className={`flex items-center gap-3 rounded-xl border p-2.5 transition-all duration-200 ${q > 0 ? "border-primary/40 bg-primary/5 shadow-sm" : "bg-card"}`}>
                  <FoodThumb name={i.name} imageUrl={i.imageUrl} size={52} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium capitalize">{i.name}</p>
                    <p className="text-sm text-muted-foreground">{rupees(i.price)}</p>
                  </div>
                  {q === 0 ? (
                    <Button size="sm" variant="outline" className="rounded-full px-4" aria-label={`Add ${i.name}`} onClick={() => change(i.id, 1)}>Add</Button>
                  ) : (
                    <div className="flex items-center gap-1 rounded-full bg-primary p-0.5 text-primary-foreground shadow-sm">
                      <button type="button" aria-label={`Remove one ${i.name}`} onClick={() => change(i.id, -1)} className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/20 active:scale-90"><Minus className="h-4 w-4" /></button>
                      <span key={q} className="fx-pop w-6 text-center text-sm font-semibold tabular-nums">{q}</span>
                      <button type="button" aria-label={`Add one ${i.name}`} onClick={() => change(i.id, 1)} className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/20 active:scale-90"><Plus className="h-4 w-4" /></button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {mineHere.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Your Orders</p>
              {mineHere.map((o) => (
                <div key={o.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-sm">
                  <span className="min-w-0 flex-1">{o.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ")}</span>
                  <span className="font-medium">{rupees(o.total)}</span><Badge variant="secondary">{o.status}</Badge>
                  {o.status === "PLACED" && <Button size="sm" variant="ghost" onClick={() => cancel(o.id)}>Cancel</Button>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t bg-background px-5 py-4">
          <div><p className="text-xs text-muted-foreground">Total</p><p className="text-lg font-semibold tabular-nums">{rupees(total)}</p></div>
          <Button disabled={busy || total <= 0} onClick={place} className="min-w-36">{busy ? "Placing..." : "Place Order"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
