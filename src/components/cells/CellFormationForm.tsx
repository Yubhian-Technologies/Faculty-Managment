"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import { raiseFormation } from "./api";

// A faculty member asks to form a new cell under the Statutory Body. Their HOD decides first, then the Principal; once approved
// they become the cell's Faculty Head.

export function CellFormationForm({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: () => void }) {
  const [f, setF] = useState({ name: "", shortName: "", purpose: "", objectives: "", notes: "" });
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  async function submit() {
    if (!f.name.trim() || !f.shortName.trim() || !f.purpose.trim() || !f.objectives.trim()) { toast({ variant: "destructive", title: "Fill in every required field." }); return; }
    setSaving(true);
    try {
      await raiseFormation({ ...f, notes: f.notes.trim() || undefined });
      toast({ variant: "success", title: "Forum request sent to your HOD." });
      setF({ name: "", shortName: "", purpose: "", objectives: "", notes: "" });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to send the forum request." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Request a New Forum</DialogTitle>
          <DialogDescription>Your HOD decides first, then the Principal. Once approved, the forum is created under the Statutory Body and you are its Faculty Head.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_10rem]">
          <div className="space-y-2"><Label>Forum Name<RequiredMark required /></Label><Input maxLength={100} placeholder="e.g. Vishnu Student Skill Centre" value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
          <div className="space-y-2"><Label>Short Name<RequiredMark required /></Label><Input maxLength={20} placeholder="e.g. VSSC" value={f.shortName} onChange={(e) => set("shortName", e.target.value)} /></div>
        </div>
        <div className="space-y-2"><Label>Purpose<RequiredMark required /></Label><Textarea rows={3} maxLength={2000} placeholder="Why this forum is needed" value={f.purpose} onChange={(e) => set("purpose", e.target.value)} /></div>
        <div className="space-y-2"><Label>Objectives and Planned Activities<RequiredMark required /></Label><Textarea rows={3} maxLength={2000} value={f.objectives} onChange={(e) => set("objectives", e.target.value)} /></div>
        <div className="space-y-2"><Label>Other Details</Label><Textarea rows={2} maxLength={2000} placeholder="Faculty who will help, resources needed, and so on" value={f.notes} onChange={(e) => set("notes", e.target.value)} /></div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving}>Send Request</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
