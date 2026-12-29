"use client";

import type { MutableRefObject } from "react";
import { useMemo, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { istDateKey } from "@/lib/attendance/istTime";
import { studentsOfIncident } from "@/lib/pdf/hostelIncidentReportTemplate";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelAllotment, HostelIncidentReport, HostelIncidentStatus, HostelRoom } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";
import { IncidentReportList } from "./IncidentReportList";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });
const CATEGORIES = ["Discipline", "Health / Medical", "Property Damage", "Safety / Security", "Late Entry / Outing", "Other"];

export function IncidentReportsTab({
  mode,
  blocks,
  colleges,
  detailBase,
  writeOpen,
  onWriteOpenChange,
  downloadTriggerRef,
  onExportStateChange,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
  detailBase: string;
  writeOpen?: boolean;
  onWriteOpenChange?: (open: boolean) => void;
  downloadTriggerRef?: MutableRefObject<(() => void) | null>;
  onExportStateChange?: (state: { count: number; downloading: boolean }) => void;
}) {
  const qc = useQueryClient();
  const isDcw = mode === "dcw";
  const isAdmin = mode === "admin";
  const [editTarget, setEditTarget] = useState<HostelIncidentReport | undefined>(undefined);
  const [localOpen, setLocalOpen] = useState(false);

  const controlled = onWriteOpenChange !== undefined;
  const formOpen = Boolean((controlled ? writeOpen : localOpen) || editTarget);
  const closeDialog = () => {
    setEditTarget(undefined);
    setLocalOpen(false);
    onWriteOpenChange?.(false);
  };

  const q = useQuery({
    queryKey: ["hostel", "incidents"],
    refetchOnMount: "always",
    queryFn: () => api<{ incidents: HostelIncidentReport[] }>("/api/hostel/incidents"),
  });

  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel", "incidents"] }); };

  const respondToIncident = async (id: string, payload: { actionTaken: string; status: HostelIncidentStatus }) => {
    await api(`/api/hostel/incidents/${id}`, "PATCH", { ...payload, mode: "respond" });
    reload();
  };

  return (
    <div className="space-y-5">
      <IncidentReportList
        incidents={q.data?.incidents ?? []}
        isLoading={q.isLoading}
        isError={q.isError}
        errorMessage={q.error instanceof Error ? q.error.message : undefined}
        onRetry={reload}
        blocks={blocks}
        colleges={colleges}
        studentHref={(r, sid) => `${detailBase}/${r.collegeId}/${sid ?? r.studentId}`}
        onEdit={isDcw ? (r) => setEditTarget(r) : undefined}
        onRespond={isAdmin ? respondToIncident : undefined}
        hideDownloadButton={Boolean(downloadTriggerRef)}
        downloadTriggerRef={downloadTriggerRef}
        onExportStateChange={onExportStateChange}
        rightAction={
          isDcw ? (
            controlled ? undefined : <Button onClick={() => setLocalOpen(true)}>Write Incident Report</Button>
          ) : isAdmin ? undefined : (
            <Badge variant="outline" className="h-9 px-3">View Only</Badge>
          )
        }
      />

      {formOpen && (
        <IncidentFormDialog
          colleges={colleges}
          blocks={blocks}
          edit={editTarget}
          onClose={closeDialog}
          onSaved={() => { closeDialog(); reload(); }}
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [studentIds, setStudentIds] = useState<string[]>(() =>
    edit ? studentsOfIncident(edit).map((s) => s.studentId) : [],
  );
  const [otherPersons, setOtherPersons] = useState(edit?.otherPersons ?? "");
  const [date, setDate] = useState(edit?.date ?? istDateKey());
  const [time, setTime] = useState(edit?.time ?? "");
  const [category, setCategory] = useState(edit?.category ?? CATEGORIES[0]);
  const [whatHappened, setWhatHappened] = useState(edit?.whatHappened ?? "");
  const [actionTaken, setActionTaken] = useState(edit?.actionTaken ?? "");
  const [status, setStatus] = useState<HostelIncidentStatus>(edit?.status ?? "OPEN");
  const [busy, setBusy] = useState(false);

  const [selectedCache, setSelectedCache] = useState<Record<string, HostelAllotment>>({});
  const studentSearchTrim = useDebouncedValue(studentSearch.trim());
  const placedQ = useQuery({
    queryKey: ["hostel", "placed", collegeId, studentSearchTrim],
    enabled: !!collegeId && studentSearchTrim.length >= 2,
    queryFn: () =>
      api<{ allotments: HostelAllotment[] }>(
        `/api/hostel/allotments?collegeId=${collegeId}&q=${encodeURIComponent(studentSearchTrim)}&limit=30`,
      ),
  });
  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", "all"],
    queryFn: () => api<{ rooms: HostelRoom[] }>("/api/hostel/rooms"),
  });

  const blockMap = useMemo(() => new Map(blocks.map((b) => [b.id, b.name])), [blocks]);
  const roomMap = useMemo(() => new Map((roomsQ.data?.rooms ?? []).map((r) => [r.id, r])), [roomsQ.data]);

  const allAllotments = useMemo(() => placedQ.data?.allotments ?? [], [placedQ.data]);
  const allotByStudent = useMemo(() => {
    const map = new Map<string, HostelAllotment>(Object.entries(selectedCache));
    for (const a of allAllotments) map.set(a.studentId, a);
    return map;
  }, [allAllotments, selectedCache]);
  const existingByStudent = useMemo(
    () => new Map((edit ? studentsOfIncident(edit) : []).map((s) => [s.studentId, s])),
    [edit],
  );

  const matchingStudents = useMemo(() => {
    if (studentSearchTrim.length < 2) return [];
    const text = studentSearchTrim.toLowerCase();
    return allAllotments.filter(
      (a) => `${a.name} ${a.regdNo}`.toLowerCase().includes(text),
    );
  }, [allAllotments, studentSearchTrim]);

  const selectedSet = new Set(studentIds);
  const toggleStudent = (id: string, checked: boolean) => {
    if (checked) {
      const found = allotByStudent.get(id);
      if (found) setSelectedCache((prev) => ({ ...prev, [id]: found }));
    }
    setStudentIds((prev) => (checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));
  };

  const describeStudent = (sid: string) => {
    const a = allotByStudent.get(sid);
    if (a) {
      const rm = roomMap.get(a.roomId);
      return {
        name: a.name,
        regdNo: a.regdNo,
        place: [blockMap.get(a.blockId) ?? "", rm ? `Room ${rm.roomNo}` : "", `Bed ${a.bedNo}`].filter(Boolean).join(" · "),
      };
    }
    const ex = existingByStudent.get(sid);
    if (ex) {
      return {
        name: ex.studentName,
        regdNo: ex.regdNo,
        place: [ex.blockName, ex.roomNo ? `Room ${ex.roomNo}` : "", ex.bedNo ? `Bed ${ex.bedNo}` : ""].filter(Boolean).join(" · "),
      };
    }
    return { name: sid, regdNo: "", place: "" };
  };

  async function submit() {
    if (studentIds.length === 0) {
      toast({ title: "Select at least one student involved.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      if (edit) {
        await api(`/api/hostel/incidents/${edit.id}`, "PATCH", {
          date,
          time,
          studentIds,
          otherPersons,
          category,
          whatHappened,
          actionTaken,
          status,
        });
        toast({ title: "Incident report updated." });
      } else {
        await api("/api/hostel/incidents", "POST", {
          collegeId,
          studentIds,
          otherPersons,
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
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Date *</Label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Time (optional)</Label>
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>

          {!edit ? (
            <div className="space-y-1.5">
              <Label className="text-xs">College *</Label>
              <Select
                value={collegeId}
                onValueChange={(v) => {
                  setCollegeId(v);
                  setStudentIds([]);
                  setStudentSearch("");
                }}
              >
                <SelectTrigger className="bg-background"><SelectValue placeholder="Select college" /></SelectTrigger>
                <SelectContent>
                  {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
              <span className="text-muted-foreground">College: </span>
              <span className="font-semibold">{edit.collegeName}</span>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Hostel Students Involved *</Label>
              <span className="text-[11px] text-muted-foreground">{studentIds.length} selected</span>
            </div>

            <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-expanded={pickerOpen}
                  className="flex h-11 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background hover:bg-muted/30 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
                >
                  <span className={studentIds.length === 0 ? "text-muted-foreground truncate" : "text-foreground truncate"}>
                    {studentIds.length === 0
                      ? "Search by name or Regd. No and select students..."
                      : studentIds.length === 1
                        ? `${describeStudent(studentIds[0]).name}${describeStudent(studentIds[0]).regdNo ? ` (${describeStudent(studentIds[0]).regdNo})` : ""}`
                        : `${studentIds.length} students selected`}
                  </span>
                  <ChevronDown className={`h-4 w-4 opacity-50 shrink-0 transition-transform ${pickerOpen ? "rotate-180" : ""}`} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-[300px] p-2 space-y-2">
                <div className="relative">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Type student name or Regd. No..."
                    className="pl-8 h-9 text-sm"
                    autoFocus
                  />
                </div>
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="text-muted-foreground">
                    {!collegeId
                      ? "Select a college first"
                      : studentSearchTrim.length < 2
                        ? "Type at least 2 characters to search"
                        : placedQ.isLoading
                          ? "Searching students..."
                          : `${matchingStudents.length} matching student(s)`}
                  </span>
                  {studentIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setStudentIds([])}
                      className="text-primary hover:underline font-medium"
                    >
                      Clear All
                    </button>
                  )}
                </div>
                {matchingStudents.length > 0 ? (
                  <div className="max-h-56 overflow-y-auto divide-y divide-border/50">
                    {matchingStudents.map((a) => {
                      const rm = roomMap.get(a.roomId);
                      const checked = selectedSet.has(a.studentId);
                      return (
                        <label
                          key={a.studentId}
                          className="flex items-start gap-2.5 px-2 py-2 text-sm cursor-pointer rounded hover:bg-muted/50"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(c) => toggleStudent(a.studentId, c === true)}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium leading-tight truncate">
                              {a.name}{a.regdNo ? ` (${a.regdNo})` : ""}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {[blockMap.get(a.blockId) ?? "", rm ? `Room ${rm.roomNo}` : "", `Bed ${a.bedNo}`].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <p className="px-2 py-3 text-xs text-muted-foreground text-center">
                    {placedQ.isLoading ? "Loading hostel students..." : "No matching allotted students found."}
                  </p>
                )}
              </PopoverContent>
            </Popover>

            {studentIds.length > 0 && (
              <div className="rounded-lg border bg-muted/20 p-2.5 space-y-1.5">
                {studentIds.map((sid, idx) => {
                  const info = describeStudent(sid);
                  return (
                    <div key={sid} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">
                        <span className="text-muted-foreground mr-1">{idx + 1}.</span>
                        <span className="font-medium">{info.name}</span>
                        {info.regdNo ? <span className="text-muted-foreground"> ({info.regdNo})</span> : null}
                        {info.place ? <span className="text-muted-foreground"> · {info.place}</span> : null}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleStudent(sid, false)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground shrink-0"
                        aria-label={`Remove ${info.name}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">Other Persons Involved</Label>
              <span className="text-[10px] text-muted-foreground">Optional</span>
            </div>
            <Input
              value={otherPersons}
              onChange={(e) => setOtherPersons(e.target.value)}
              placeholder="e.g. Mr. Akhil, external / day-scholar names if any"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as HostelIncidentStatus)}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="OPEN">Open</SelectItem>
                  <SelectItem value="RESOLVED">Resolved</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">What Happened *</Label>
            <Textarea rows={3} value={whatHappened} onChange={(e) => setWhatHappened(e.target.value)} placeholder="Describe the incident clearly." />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs">
                {status === "RESOLVED" ? "Action Taken *" : "Action Taken"}
              </Label>
              {status !== "RESOLVED" && (
                <span className="text-[10px] text-muted-foreground">Optional while Open</span>
              )}
            </div>
            <Textarea
              rows={3}
              value={actionTaken}
              onChange={(e) => setActionTaken(e.target.value)}
              placeholder={
                status === "RESOLVED"
                  ? "Describe the action taken and final resolution."
                  : "Optional initial note (can be filled or resolved later)."
              }
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy || studentIds.length === 0}>{busy ? "Saving..." : "Save Report"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
