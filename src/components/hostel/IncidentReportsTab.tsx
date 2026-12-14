"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelAllotment, HostelIncidentReport, HostelIncidentStatus, HostelRoom } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";
import { IncidentReportList } from "./IncidentReportList";

const sel = "h-9 rounded-md border bg-background px-2 text-sm";
const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });
const CATEGORIES = ["Discipline", "Health / Medical", "Property Damage", "Safety / Security", "Late Entry / Outing", "Other"];

export function IncidentReportsTab({
  mode,
  blocks,
  colleges,
  detailBase,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
  detailBase: string;
}) {
  const qc = useQueryClient();
  const isDcw = mode === "dcw";
  const [dialogOpen, setDialogOpen] = useState<{ open: boolean; edit?: HostelIncidentReport }>({ open: false });

  const q = useQuery({
    queryKey: ["hostel", "incidents"],
    refetchOnMount: "always",
    queryFn: () => api<{ incidents: HostelIncidentReport[] }>("/api/hostel/incidents"),
  });

  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel", "incidents"] }); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <p className="text-sm text-muted-foreground">Daily hostel incident reports recorded by the Deputy Chief Warden.</p>
          {!isDcw && <Badge variant="outline">View Only</Badge>}
        </div>
        {isDcw && (
          <Button size="sm" onClick={() => setDialogOpen({ open: true })}>
            Write Incident Report
          </Button>
        )}
      </div>

      <IncidentReportList
        incidents={q.data?.incidents ?? []}
        isLoading={q.isLoading}
        isError={q.isError}
        errorMessage={q.error instanceof Error ? q.error.message : undefined}
        onRetry={reload}
        blocks={blocks}
        studentHref={(r) => `${detailBase}/${r.collegeId}/${r.studentId}`}
        onEdit={isDcw ? (r) => setDialogOpen({ open: true, edit: r }) : undefined}
      />

      {dialogOpen.open && (
        <IncidentFormDialog
          colleges={colleges}
          blocks={blocks}
          edit={dialogOpen.edit}
          onClose={() => setDialogOpen({ open: false })}
          onSaved={() => { setDialogOpen({ open: false }); reload(); }}
        />
      )}
    </div>
  );
}

function IncidentFormDialog({
  colleges,
  blocks,
  edit,
  onClose,
  onSaved,
}: {
  colleges: { id: string; name: string }[];
  blocks: BlockSummary[];
  edit?: HostelIncidentReport;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [collegeId, setCollegeId] = useState(edit?.collegeId ?? colleges[0]?.id ?? "");
  const [studentSearch, setStudentSearch] = useState("");
  const [studentId, setStudentId] = useState(edit?.studentId ?? "");
  const [date, setDate] = useState(edit?.date ?? istDateKey());
  const [time, setTime] = useState(edit?.time ?? "");
  const [category, setCategory] = useState(edit?.category ?? CATEGORIES[0]);
  const [whatHappened, setWhatHappened] = useState(edit?.whatHappened ?? "");
  const [actionTaken, setActionTaken] = useState(edit?.actionTaken ?? "");
  const [status, setStatus] = useState<HostelIncidentStatus>(edit?.status ?? "OPEN");
  const [busy, setBusy] = useState(false);

  const placedQ = useQuery({
    queryKey: ["hostel", "placed", collegeId],
    enabled: !edit && !!collegeId,
    queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?collegeId=${collegeId}`),
  });
  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", "all"],
    enabled: !edit,
    queryFn: () => api<{ rooms: HostelRoom[] }>("/api/hostel/rooms"),
  });

  const blockMap = useMemo(() => new Map(blocks.map((b) => [b.id, b.name])), [blocks]);
  const roomMap = useMemo(() => new Map((roomsQ.data?.rooms ?? []).map((r) => [r.id, r])), [roomsQ.data]);

  const students = useMemo(() => {
    const text = studentSearch.trim().toLowerCase();
    return (placedQ.data?.allotments ?? []).filter(
      (a) => !text || `${a.name} ${a.regdNo}`.toLowerCase().includes(text),
    );
  }, [placedQ.data, studentSearch]);

  const pickedAllot = (placedQ.data?.allotments ?? []).find((a) => a.studentId === studentId);
  const pickedRoom = pickedAllot ? roomMap.get(pickedAllot.roomId) : undefined;

  async function submit() {
    setBusy(true);
    try {
      if (edit) {
        await api(`/api/hostel/incidents/${edit.id}`, "PATCH", {
          date,
          time,
          category,
          whatHappened,
          actionTaken,
          status,
        });
        toast({ title: "Incident report updated." });
      } else {
        await api("/api/hostel/incidents", "POST", {
          collegeId,
          studentId,
          date,
          time,
          category,
          whatHappened,
          actionTaken,
          status,
        });
        toast({ title: "Incident report recorded." });
      }
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{edit ? "Update Incident Report" : "Write Daily Incident Report"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Date *</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Time (optional)</Label>
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>

          {!edit ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs">College *</Label>
                  <select className={`${sel} w-full`} value={collegeId} onChange={(e) => { setCollegeId(e.target.value); setStudentId(""); }}>
                    {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Filter Student</Label>
                  <Input value={studentSearch} onChange={(e) => setStudentSearch(e.target.value)} placeholder="Name or Regd. No" />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Hostel Student *</Label>
                <select className={`${sel} w-full`} value={studentId} onChange={(e) => setStudentId(e.target.value)}>
                  <option value="">Select a student</option>
                  {students.map((a) => {
                    const rm = roomMap.get(a.roomId);
                    return (
                      <option key={a.studentId} value={a.studentId}>
                        {a.name}{a.regdNo ? ` (${a.regdNo})` : ""} — {blockMap.get(a.blockId) ?? ""} {rm ? `Room ${rm.roomNo}` : ""} Bed {a.bedNo}
                      </option>
                    );
                  })}
                </select>
              </div>
              {pickedAllot && (
                <p className="text-xs text-muted-foreground rounded-md border bg-muted/30 px-3 py-2">
                  Room details auto-attached: <strong>{blockMap.get(pickedAllot.blockId)}</strong>
                  {pickedRoom ? ` · Room ${pickedRoom.roomNo} (Floor ${pickedRoom.floor === 0 ? "Ground" : pickedRoom.floor})` : ""} · Bed {pickedAllot.bedNo}
                </p>
              )}
            </>
          ) : (
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs space-y-0.5">
              <p className="font-semibold text-sm">{edit.studentName}{edit.regdNo ? ` · ${edit.regdNo}` : ""}</p>
              <p className="text-muted-foreground">
                {[edit.collegeName, edit.blockName, edit.roomNo ? `Room ${edit.roomNo}` : null, edit.bedNo ? `Bed ${edit.bedNo}` : null].filter(Boolean).join(" · ")}
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Category</Label>
              <select className={`${sel} w-full`} value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Status</Label>
              <select className={`${sel} w-full`} value={status} onChange={(e) => setStatus(e.target.value as HostelIncidentStatus)}>
                <option value="OPEN">Open</option>
                <option value="RESOLVED">Resolved</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">What Happened *</Label>
            <Textarea rows={3} value={whatHappened} onChange={(e) => setWhatHappened(e.target.value)} placeholder="Describe the incident clearly." />
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Action Taken *</Label>
            <Textarea rows={3} value={actionTaken} onChange={(e) => setActionTaken(e.target.value)} placeholder="Describe the action taken or follow-up steps." />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy || (!edit && !studentId)}>{busy ? "Saving..." : "Save Report"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
