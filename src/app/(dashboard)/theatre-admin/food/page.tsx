"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { api, rupees } from "@/lib/theatre/client";
import { useDialogs } from "@/components/theatre/useDialogs";
import type { TheatreFoodItem } from "@/types/theatre";

export default function FoodMenuPage() {
  const qc = useQueryClient();
  const { confirm, ask, dialogs } = useDialogs();
  const q = useQuery({ queryKey: ["theatre-food"], queryFn: () => api<{ items: TheatreFoodItem[] }>("/api/college/theatre/food") });
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["theatre-food"] });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast({ title: ok }); refresh(); } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  };
  const add = () => run(async () => { await api("/api/college/theatre/food", "POST", { name, price: Number(price) }); setName(""); setPrice(""); }, "Item added.");

  return (
    <div className="space-y-6">
      {dialogs}
      <PageHeader title="Food Menu" description="Items students can order to their seat during a show. Payment is at the counter." />
      <Card><CardContent className="flex flex-wrap items-end gap-3 p-4">
        <div className="space-y-1.5"><Label htmlFor="fn">Item Name</Label><Input id="fn" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></div>
        <div className="space-y-1.5"><Label htmlFor="fp">Price</Label><Input id="fp" type="number" min={0} className="w-28" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <Button onClick={add}>Add Item</Button>
      </CardContent></Card>
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      <Card><CardContent className="divide-y p-0">
        {(q.data?.items ?? []).length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No items yet.</p>}
        {(q.data?.items ?? []).map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-3 p-4">
            <span className="min-w-0 flex-1 font-medium">{i.name}</span>
            <span className="text-sm">{rupees(i.price)}</span>
            <Badge variant={i.available ? "default" : "secondary"}>{i.available ? "Available" : "Hidden"}</Badge>
            <Button size="sm" variant="outline" onClick={() => run(() => api(`/api/college/theatre/food/${i.id}`, "PATCH", { name: i.name, price: i.price, available: !i.available }), i.available ? "Item hidden from students." : "Item shown to students.")}>{i.available ? "Hide" : "Show"}</Button>
            <Button size="sm" variant="outline" onClick={async () => {
              const p = await ask({ title: `Change Price - ${i.name}`, label: "New price", initial: String(i.price), type: "number", confirmLabel: "Save Price" });
              if (p != null) run(() => api(`/api/college/theatre/food/${i.id}`, "PATCH", { name: i.name, price: Number(p), available: i.available }), "Price saved.");
            }}>Change Price</Button>
            <Button size="sm" variant="ghost" onClick={async () => {
              if (await confirm({ title: `Remove ${i.name}?`, description: "Orders already placed keep their own name and price.", confirmLabel: "Remove", destructive: true })) run(() => api(`/api/college/theatre/food/${i.id}`, "DELETE"), "Item removed.");
            }}>Remove</Button>
          </div>
        ))}
      </CardContent></Card>
    </div>
  );
}
