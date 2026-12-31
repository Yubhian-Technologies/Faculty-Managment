"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2, Pencil, Sun } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import { formatDate, toDateInputValue } from "@/lib/utils";
import { istDateKey } from "@/lib/attendance/istTime";
import { recentCalendarYears } from "@/lib/college/holidayYearTable";
import type { SummerHoliday } from "@/types";

function emptySummerForm(academicYear = istDateKey().slice(0, 4)) {
  return { academicYear, fromDate: "", toDate: "" };
}

// Summer Vacation - one continuous from/to break per year. Shown as a banner across every role's
// Leave module from the day before it begins (see SummerHolidayBanner.tsx).
export function SummerVacationCard({ viewOnly = false }: { viewOnly?: boolean }) {
  const [summerHolidays, setSummerHolidays] = useState<SummerHoliday[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(() => emptySummerForm());
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SummerHoliday | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [loadError, setLoadError] = useState(false);

  function load() {
    setIsLoading(true);
    setLoadError(false);
    fetch("/api/college/summer-holidays")
      .then((r) => (r.ok ? (r.json() as Promise<{ summerHolidays: SummerHoliday[] }>) : Promise.reject(new Error())))
      .then((d) => setSummerHolidays(d.summerHolidays ?? []))
      .catch(() => setLoadError(true))
      .finally(() => setIsLoading(false));
  }

  useEffect(() => {
    void (async () => { load(); })();
  }, []);

  function openDialog(existing?: SummerHoliday) {
    setForm(
      existing
        ? { academicYear: toDateInputValue(existing.fromDate).slice(0, 4), fromDate: toDateInputValue(existing.fromDate), toDate: toDateInputValue(existing.toDate) }
        : emptySummerForm()
    );
    setOpen(true);
  }

  async function handleSave() {
    if (!form.academicYear || !form.fromDate || !form.toDate) {
      toast({ variant: "destructive", title: "Select a year, a From date and a To date." });
      return;
    }
    if (form.toDate < form.fromDate) {
      toast({ variant: "destructive", title: "The To date cannot be before the From date." });
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/college/summer-holidays", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to save summer holidays");
      toast({ variant: "success", title: "Summer holidays saved." });
      setOpen(false);
      load();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save summer holidays" });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/college/summer-holidays/${deleteTarget.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: "Summer holidays removed." });
      setDeleteTarget(null);
      load();
    } catch {
      toast({ variant: "destructive", title: "Unable to remove summer holidays" });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5">
                <Sun className="h-4 w-4 text-muted-foreground" />
                Summer Vacation
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">One summer break per year. A notice appears on everyone&apos;s Leave page from the day before it starts.</p>
            </div>
            {!viewOnly && <Button variant="outline" size="sm" onClick={() => openDialog()}>
              <Plus className="h-3.5 w-3.5 mr-1.5" />Set Summer Vacation
            </Button>}
          </div>
          {isLoading ? (
            <div className="h-10 animate-shimmer rounded-lg" />
          ) : loadError ? (
            <p className="text-xs text-destructive">Unable to load the summer holidays. Reload the page to try again.</p>
          ) : summerHolidays.length === 0 ? (
            <p className="text-xs text-muted-foreground">No summer holidays have been set for any year.</p>
          ) : (
            <div className="space-y-2">
              {summerHolidays.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 flex-wrap">
                  <div className="text-sm">
                    <span className="font-medium">{toDateInputValue(s.fromDate).slice(0, 4)}</span>
                    <span className="text-muted-foreground"> &middot; {formatDate(s.fromDate)} &ndash; {formatDate(s.toDate)}</span>
                  </div>
                  {!viewOnly && (
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" className="h-10 w-10 sm:h-8 sm:w-8" aria-label="Edit summer vacation" onClick={() => openDialog(s)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-10 w-10 sm:h-8 sm:w-8 text-destructive hover:text-destructive hover:bg-destructive/10" aria-label="Remove summer vacation" onClick={() => setDeleteTarget(s)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set Summer Vacation</DialogTitle>
            <DialogDescription>One range per year. Setting it again for the same year replaces the existing range.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Year</Label>
              <Select value={form.academicYear} onValueChange={(v) => setForm((f) => ({ ...f, academicYear: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {recentCalendarYears(istDateKey()).map((y) => <SelectItem key={y} value={y}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>From</Label>
                <Input type="date" value={form.fromDate} max={form.toDate || undefined} onChange={(e) => setForm((f) => ({ ...f, fromDate: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>To</Label>
                <Input type="date" value={form.toDate} min={form.fromDate || undefined} onChange={(e) => setForm((f) => ({ ...f, toDate: e.target.value }))} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSave()} loading={isSaving}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}
        title="Remove summer holidays?"
        description={`This will remove the ${deleteTarget ? toDateInputValue(deleteTarget.fromDate).slice(0, 4) : ""} summer holidays range and its Leave-module banner. This cannot be undone.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDelete()}
        loading={isDeleting}
      />
    </>
  );
}
