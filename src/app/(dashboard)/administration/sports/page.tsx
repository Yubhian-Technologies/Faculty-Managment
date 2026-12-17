"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Pencil, Trophy, Trash2, CheckCircle2, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";

interface CollegeOption { id: string; name: string; code: string }
interface SportsGameRow {
  id: string;
  name: string;
  code?: string;
  description?: string;
  collegeIds: string[];
  collegeNames: Record<string, string>;
  isActive: boolean;
  coachCount?: number;
}

export default function LocationSportsPage() {
  const [games, setGames] = useState<SportsGameRow[]>([]);
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SportsGameRow | null>(null);

  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [selectedColleges, setSelectedColleges] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/location/sports", { cache: "no-store" });
      const data = (await res.json()) as { games?: SportsGameRow[]; colleges?: CollegeOption[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to load sports games.");
      setGames(data.games ?? []);
      setColleges(data.colleges ?? []);
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function openCreate() {
    setEditing(null);
    setName("");
    setCode("");
    setDescription("");
    setSelectedColleges(colleges.map((c) => c.id));
    setDialogOpen(true);
  }

  function openEdit(g: SportsGameRow) {
    setEditing(g);
    setName(g.name);
    setCode(g.code ?? "");
    setDescription(g.description ?? "");
    setSelectedColleges(g.collegeIds ?? []);
    setDialogOpen(true);
  }

  function toggleCollege(id: string, checked: boolean) {
    setSelectedColleges((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));
  }

  async function handleSave() {
    if (!name.trim()) {
      toast({ variant: "destructive", title: "Enter the game name." });
      return;
    }
    if (selectedColleges.length === 0) {
      toast({ variant: "destructive", title: "Select at least one college in this location." });
      return;
    }
    setSaving(true);
    try {
      const url = editing ? `/api/location/sports/${editing.id}` : "/api/location/sports";
      const method = editing ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), code: code.trim(), description: description.trim(), collegeIds: selectedColleges }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to save game.");
      toast({ variant: "success", title: editing ? "Game updated." : "Game added." });
      setDialogOpen(false);
      await load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(g: SportsGameRow) {
    try {
      const res = await fetch(`/api/location/sports/${g.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !g.isActive }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to update status.");
      toast({ variant: "success", title: g.isActive ? "Game deactivated." : "Game activated." });
      await load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    }
  }

  async function handleDelete(g: SportsGameRow) {
    try {
      const res = await fetch(`/api/location/sports/${g.id}`, { method: "DELETE" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to delete game.");
      toast({ variant: "success", title: "Game deleted." });
      await load();
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sports & Games"
        description="Add games location-wise and choose which colleges in this location participate. Assigned colleges see these games under Special Faculty."
        actions={
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" /> Add Game
          </Button>
        }
      />

      {loading ? (
        <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />
      ) : games.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            <Trophy className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />
            No games added for this location yet. Click <strong>Add Game</strong> to create one.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {games.map((g) => (
            <Card key={g.id} className={!g.isActive ? "opacity-70" : undefined}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Trophy className="h-4 w-4 text-primary" />
                      {g.name}
                    </CardTitle>
                    {g.code && <p className="text-xs font-mono text-muted-foreground mt-0.5">{g.code}</p>}
                  </div>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${g.isActive ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>
                    {g.isActive ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                    {g.isActive ? "Active" : "Inactive"}
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {g.description && <p className="text-xs text-muted-foreground">{g.description}</p>}
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Participating Colleges ({g.collegeIds?.length ?? 0})</p>
                  <div className="flex flex-wrap gap-1.5">
                    {(g.collegeIds ?? []).map((cid) => (
                      <span key={cid} className="rounded bg-muted px-2 py-0.5 text-xs">
                        {g.collegeNames?.[cid] ?? cid}
                      </span>
                    ))}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Assigned Coaches: <strong>{g.coachCount ?? 0}</strong></p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" onClick={() => openEdit(g)}>
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void toggleActive(g)}>
                    {g.isActive ? "Deactivate" : "Activate"}
                  </Button>
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void handleDelete(g)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Game" : "Add Game"}</DialogTitle>
            <DialogDescription>Configure the game and select the colleges in this location that offer it.</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="game-name">Game Name *</Label>
                <Input id="game-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cricket, Basketball" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="game-code">Code (Optional)</Label>
                <Input id="game-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. CRICKET" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="game-desc">Description (Optional)</Label>
              <Textarea id="game-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Colleges in this Location *</Label>
                <div className="flex gap-2 text-xs">
                  <button type="button" className="text-primary hover:underline" onClick={() => setSelectedColleges(colleges.map((c) => c.id))}>Select All</button>
                  <button type="button" className="text-muted-foreground hover:underline" onClick={() => setSelectedColleges([])}>Clear</button>
                </div>
              </div>
              <div className="max-h-48 space-y-2 overflow-y-auto rounded-md border p-3">
                {colleges.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox
                      checked={selectedColleges.includes(c.id)}
                      onCheckedChange={(checked) => toggleCollege(c.id, checked === true)}
                    />
                    <span className="flex-1">{c.name}</span>
                    {c.code && <span className="text-xs text-muted-foreground font-mono">{c.code}</span>}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSave()} loading={saving}>{editing ? "Save Changes" : "Add Game"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

