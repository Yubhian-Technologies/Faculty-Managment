"use client";

import { useMemo, useState } from "react";
import {
  BedDouble,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  DoorOpen,
  Eye,
  IndianRupee,
  LogOut,
  Pencil,
  Phone,
  Plus,
  UserCheck,
  XCircle,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelAllotment, HostelRoom, HostelTempAllocation, HostelTempAllocationType } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TRANSIT_REASONS = ["Campus Visit", "Fee / Document Work", "Counselling Meeting", "Medical / Emergency", "Other"];
const TEMP_REASONS = ["Placement / Interview", "Project Work", "Exam / Supply", "Convocation / Certificate", "Workshop / Event", "Other"];
const RELATIONSHIPS = ["Father", "Mother", "Parents", "Guardian", "Family Member", "Other"];
const ID_PROOFS = ["Aadhaar Card", "College ID", "Driving License", "Voter ID", "Passport", "PAN Card"];
const PAYMENT_MODES = ["Cash", "UPI", "Online Transfer", "Card", "Fee Exempted"];

function fmtDateShort(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const mon = MONTHS[Number(m[2]) - 1];
  return mon ? `${m[3]} ${mon} ${m[1]}` : `${m[3]}-${m[2]}-${m[1]}`;
}

function fmtTime12(t: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  if (!m) return t;
  const h = Number(m[1]);
  const suffix = h >= 12 ? "PM" : "AM";
  const hr12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(hr12).padStart(2, "0")}:${m[2]} ${suffix}`;
}

function fmtRupees(n: number): string {
  return `₹${Number(n || 0).toLocaleString("en-IN")}`;
}

function addHoursIst(date: string, time: string, hours: number): { date: string; time: string } {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return { date, time };
  const utc = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2])) + hours * 3600_000;
  const d = new Date(utc);
  const y = d.getUTCFullYear();
  const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hr = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return { date: `${y}-${mon}-${day}`, time: `${hr}:${min}` };
}

export function TempAllocationsTab({
  mode,
  blocks,
  colleges,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
}) {
  const qc = useQueryClient();
  const canManage = mode === "dcw";
  const [typeFilter, setTypeFilter] = useState<"ALL" | HostelTempAllocationType>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "COMPLETED" | "CANCELLED">("ALL");
  const [feeFilter, setFeeFilter] = useState<"ALL" | "PAID" | "PENDING">("ALL");
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [createType, setCreateType] = useState<HostelTempAllocationType | null>(null);
  const [detailsTarget, setDetailsTarget] = useState<HostelTempAllocation | null>(null);
  const [editTarget, setEditTarget] = useState<HostelTempAllocation | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["hostel", "temp-allocations"],
    refetchOnMount: "always",
    queryFn: () => api<{ allocations: HostelTempAllocation[] }>("/api/hostel/temp-allocations"),
  });

  const allocations = useMemo(() => q.data?.allocations ?? [], [q.data]);

  const stats = useMemo(() => {
    let activeTransit = 0;
    let totalTransit = 0;
    let activeTemp = 0;
    let totalTemp = 0;
    let paidAmount = 0;
    let pendingAmount = 0;
    let pendingCount = 0;
    let hostelActive = 0;
    let guestActive = 0;

    for (const a of allocations) {
      if (a.allocationType === "TRANSIT") {
        totalTransit++;
        if (a.status === "ACTIVE") activeTransit++;
      } else {
        totalTemp++;
        if (a.status === "ACTIVE") activeTemp++;
      }
      if (a.status !== "CANCELLED") {
        if (a.feeStatus === "PAID") paidAmount += a.feeAmount;
        else {
          pendingAmount += a.feeAmount;
          pendingCount++;
        }
      }
      if (a.status === "ACTIVE") {
        if (a.roomSource === "HOSTEL_ROOM") hostelActive++;
        else guestActive++;
      }
    }
    return { activeTransit, totalTransit, activeTemp, totalTemp, paidAmount, pendingAmount, pendingCount, hostelActive, guestActive };
  }, [allocations]);

  const filtered = useMemo(() => {
    const text = search.trim().toLowerCase();
    return allocations.filter((a) => {
      if (typeFilter !== "ALL" && a.allocationType !== typeFilter) return false;
      if (statusFilter !== "ALL" && a.status !== statusFilter) return false;
      if (feeFilter !== "ALL" && a.feeStatus !== feeFilter) return false;
      if (blockFilter === "GUEST_ONLY" && a.roomSource !== "GUEST_ROOM") return false;
      if (blockFilter !== "ALL" && blockFilter !== "GUEST_ONLY" && a.blockId !== blockFilter) return false;
      if (text) {
        const hay = [
          a.occupantName,
          a.mobile,
          a.studentName,
          a.studentRegdNo,
          a.roomNo,
          a.blockName,
          a.purpose,
          a.idProofNumber ?? "",
          a.collegeName ?? "",
        ].join(" ").toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }, [allocations, typeFilter, statusFilter, feeFilter, blockFilter, search]);

  const reload = () => { void qc.invalidateQueries({ queryKey: ["hostel", "temp-allocations"] }); };

  async function quickAction(a: HostelTempAllocation, patch: Record<string, unknown>, message: string) {
    setBusyId(a.id);
    try {
      await api(`/api/hostel/temp-allocations/${a.id}`, "PATCH", patch);
      toast({ title: message });
      reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <DoorOpen className="h-3.5 w-3.5" /> Transit Rooms (Parents)
          </p>
          <p className="text-xl font-semibold">{stats.activeTransit} Active</p>
          <p className="text-[11px] text-muted-foreground">{stats.totalTransit} total parent visit stays</p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <BedDouble className="h-3.5 w-3.5" /> Temporary Stays (Students)
          </p>
          <p className="text-xl font-semibold">{stats.activeTemp} Active</p>
          <p className="text-[11px] text-muted-foreground">{stats.totalTemp} total temporary allocations</p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <IndianRupee className="h-3.5 w-3.5" /> Fees Collected
          </p>
          <p className="text-xl font-semibold">{fmtRupees(stats.paidAmount)}</p>
          <p className="text-[11px] text-muted-foreground">
            {fmtRupees(stats.pendingAmount)} pending ({stats.pendingCount})
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 space-y-1">
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5" /> Active Room Split
          </p>
          <p className="text-xl font-semibold">{stats.hostelActive + stats.guestActive} Occupied</p>
          <p className="text-[11px] text-muted-foreground">
            {mode === "warden"
              ? `${stats.hostelActive} in your hostel block(s)`
              : `${stats.hostelActive} hostel · ${stats.guestActive} guest room`}
          </p>
        </div>
      </div>

      {/* Type Switcher + Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={typeFilter === "ALL" ? "default" : "outline"} onClick={() => setTypeFilter("ALL")}>
            All ({allocations.length})
          </Button>
          <Button size="sm" variant={typeFilter === "TRANSIT" ? "default" : "outline"} onClick={() => setTypeFilter("TRANSIT")}>
            Transit Rooms — Parents ({stats.totalTransit})
          </Button>
          <Button size="sm" variant={typeFilter === "TEMPORARY" ? "default" : "outline"} onClick={() => setTypeFilter("TEMPORARY")}>
            Temporary Stays — Students ({stats.totalTemp})
          </Button>
        </div>

        {canManage ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setCreateType("TRANSIT")}>
              <Plus className="h-4 w-4 mr-1.5" />
              Allocate Transit Room
            </Button>
            <Button size="sm" onClick={() => setCreateType("TEMPORARY")}>
              <Plus className="h-4 w-4 mr-1.5" />
              Allocate Temporary Room
            </Button>
          </div>
        ) : (
          <Badge variant="outline" className="h-8 px-3">
            {mode === "warden"
              ? "View Only · Hostel Rooms Assigned in Your Blocks"
              : "View Only · Allocated by Deputy Chief Warden"}
          </Badge>
        )}
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor="temp-status" className="text-xs text-muted-foreground">Status</Label>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
            <SelectTrigger id="temp-status" className="h-9 w-full sm:w-40 bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Statuses</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="COMPLETED">Checked Out</SelectItem>
              <SelectItem value="CANCELLED">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="temp-fee" className="text-xs text-muted-foreground">Fee Status</Label>
          <Select value={feeFilter} onValueChange={(v) => setFeeFilter(v as typeof feeFilter)}>
            <SelectTrigger id="temp-fee" className="h-9 w-full sm:w-36 bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Fees</SelectItem>
              <SelectItem value="PAID">Paid</SelectItem>
              <SelectItem value="PENDING">Pending</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="temp-block" className="text-xs text-muted-foreground">Hostel / Room Type</Label>
          <Select value={blockFilter} onValueChange={setBlockFilter}>
            <SelectTrigger id="temp-block" className="h-9 w-full sm:w-48 bg-background"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Rooms</SelectItem>
              {mode !== "warden" && <SelectItem value="GUEST_ONLY">Guest / Transit Rooms</SelectItem>}
              {blocks.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
          <Label htmlFor="temp-search" className="text-xs text-muted-foreground">Search</Label>
          <Input
            id="temp-search"
            className="h-9 bg-background"
            placeholder="Name, phone, room, student, Regd No..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {q.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{q.error instanceof Error ? q.error.message : "Unable to load room allocations."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      {/* List */}
      <div className="space-y-3">
        {filtered.map((a) => {
          const isTransit = a.allocationType === "TRANSIT";
          const isBusy = busyId === a.id;

          return (
            <div key={a.id} className="rounded-xl border bg-card p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={isTransit ? "secondary" : "default"}>
                      {isTransit ? "Transit Room (Parent)" : "Temporary Room (Student)"}
                    </Badge>
                    <Badge variant="outline">
                      {a.roomSource === "HOSTEL_ROOM"
                        ? `${a.blockName} · Room ${a.roomNo}${a.bedNo ? ` · Bed ${a.bedNo}` : ""}`
                        : `Guest Room: ${a.roomNo}`}
                    </Badge>
                    {a.status === "ACTIVE" ? (
                      <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Active</Badge>
                    ) : a.status === "COMPLETED" ? (
                      <Badge variant="outline">Checked Out</Badge>
                    ) : (
                      <Badge variant="destructive">Cancelled</Badge>
                    )}
                    <Badge
                      variant={a.feeStatus === "PAID" ? "outline" : "destructive"}
                      className={a.feeStatus === "PAID" ? "border-emerald-500/60 text-emerald-700 dark:text-emerald-400" : undefined}
                    >
                      {fmtRupees(a.feeAmount)} · {a.feeStatus}
                    </Badge>
                  </div>

                  <p className="font-semibold text-base">
                    {a.occupantName}
                    {isTransit && a.relationship ? (
                      <span className="text-xs font-normal text-muted-foreground ml-2">({a.relationship})</span>
                    ) : null}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" /> {a.mobile}</span>
                    {a.studentName && (
                      <span className="inline-flex items-center gap-1">
                        <UserCheck className="h-3.5 w-3.5" />
                        {isTransit ? "Student:" : "Regd:"} {isTransit ? a.studentName : ""}{a.studentRegdNo ? ` (${a.studentRegdNo})` : ""}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3.5 w-3.5" />
                      {fmtDateShort(a.checkInDate)} {fmtTime12(a.checkInTime)} → {fmtDateShort(a.checkOutDate)} {fmtTime12(a.checkOutTime)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => setDetailsTarget(a)}>
                    <Eye className="h-3.5 w-3.5 mr-1.5" />
                    Details
                  </Button>
                  {canManage && a.status === "ACTIVE" && a.feeStatus === "PENDING" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => quickAction(a, { feeStatus: "PAID" }, "Fee marked as Paid.")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      Mark Paid
                    </Button>
                  )}
                  {canManage && a.status === "ACTIVE" && (
                    <>
                      <Button
                        size="sm"
                        disabled={isBusy}
                        onClick={() => quickAction(a, { status: "COMPLETED" }, "Visitor checked out and room freed.")}
                      >
                        <LogOut className="h-3.5 w-3.5 mr-1" />
                        Check Out
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => setEditTarget(a)}
                        aria-label={`Edit ${a.occupantName}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
                <span className="line-clamp-1">
                  <strong className="text-foreground">Purpose:</strong> {a.purpose}
                </span>
                <span className="text-[11px] shrink-0">
                  Allocated by {a.allocatedByName}{a.guestCount > 1 ? ` · ${a.guestCount} guests` : ""}
                </span>
              </div>
            </div>
          );
        })}

        {!filtered.length && !q.isError && (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {q.isLoading
              ? "Loading transit & temporary room allocations..."
              : mode === "warden"
                ? "No transit or temporary room allocations in your assigned hostel blocks."
                : "No transit or temporary room allocations match the selected filters."}
          </div>
        )}
      </div>

      {createType && canManage && (
        <CreateTempAllocationDialog
          initialType={createType}
          blocks={blocks}
          colleges={colleges}
          onClose={() => setCreateType(null)}
          onSaved={() => { setCreateType(null); reload(); }}
        />
      )}

      {editTarget && canManage && (
        <EditTempAllocationDialog
          allocation={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => { setEditTarget(null); reload(); }}
        />
      )}

      {detailsTarget && (
        <TempAllocationDetailsDialog
          allocation={detailsTarget}
          onClose={() => setDetailsTarget(null)}
        />
      )}
    </div>
  );
}

function CreateTempAllocationDialog({
  initialType,
  blocks,
  colleges,
  onClose,
  onSaved,
}: {
  initialType: HostelTempAllocationType;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const defaultInDate = istDateKey();
  const defaultInTime = istTimeHHMM();

  const [allocationType, setAllocationType] = useState<HostelTempAllocationType>(initialType);
  const [roomSource, setRoomSource] = useState<"HOSTEL_ROOM" | "GUEST_ROOM">(blocks.length > 0 ? "HOSTEL_ROOM" : "GUEST_ROOM");
  const [blockId, setBlockId] = useState(blocks[0]?.id ?? "");
  const [floorFilter, setFloorFilter] = useState("ALL");
  const [roomId, setRoomId] = useState("");
  const [bedNo, setBedNo] = useState("");
  const [manualRoomNo, setManualRoomNo] = useState("");

  // Student lookup (from active hostelers in selected college/block or manual)
  const [collegeId, setCollegeId] = useState("");
  const [studentQuery, setStudentQuery] = useState("");
  const [studentId, setStudentId] = useState("");
  const [studentName, setStudentName] = useState("");
  const [studentRegdNo, setStudentRegdNo] = useState("");

  // Occupant & visit details
  const [occupantName, setOccupantName] = useState("");
  const [relationship, setRelationship] = useState("Father");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [guestCount, setGuestCount] = useState(initialType === "TRANSIT" ? "2" : "1");
  const [idProofType, setIdProofType] = useState("Aadhaar Card");
  const [idProofNumber, setIdProofNumber] = useState("");
  const [address, setAddress] = useState("");
  const [purposeOption, setPurposeOption] = useState(initialType === "TRANSIT" ? "Campus Visit" : "Placement / Interview");
  const [customPurpose, setCustomPurpose] = useState("");

  // Timings
  const [checkInDate, setCheckInDate] = useState(defaultInDate);
  const [checkInTime, setCheckInTime] = useState(defaultInTime);
  const [checkOutDate, setCheckOutDate] = useState(
    initialType === "TRANSIT" ? defaultInDate : addHoursIst(defaultInDate, "00:00", 24).date,
  );
  const [checkOutTime, setCheckOutTime] = useState(
    initialType === "TRANSIT" ? addHoursIst(defaultInDate, defaultInTime, 2).time : "18:00",
  );

  // Fees (text box amount)
  const [feeAmount, setFeeAmount] = useState("");
  const [feeStatus, setFeeStatus] = useState<"PAID" | "PENDING">("PAID");
  const [paymentMode, setPaymentMode] = useState("Cash");
  const [feeReceiptNo, setFeeReceiptNo] = useState("");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);

  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", blockId],
    enabled: roomSource === "HOSTEL_ROOM" && Boolean(blockId),
    queryFn: () => api<{ rooms: HostelRoom[] }>(`/api/hostel/rooms?blockId=${blockId}`),
  });

  const blockAllotsQ = useQuery({
    queryKey: ["hostel", "allots", blockId],
    enabled: roomSource === "HOSTEL_ROOM" && Boolean(blockId),
    queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?blockId=${blockId}`),
  });

  const trimmedLookup = useDebouncedValue(studentQuery.trim());
  const allAllotsQ = useQuery({
    queryKey: ["hostel", "allots", "lookup", trimmedLookup],
    enabled: trimmedLookup.length >= 2,
    queryFn: () =>
      api<{ allotments: HostelAllotment[] }>(
        `/api/hostel/allotments?q=${encodeURIComponent(trimmedLookup)}&limit=20`,
      ),
  });

  const rooms = useMemo(() => (roomsQ.data?.rooms ?? []).filter((r) => r.active), [roomsQ.data]);
  const blockAllots = useMemo(() => blockAllotsQ.data?.allotments ?? [], [blockAllotsQ.data]);

  const floors = useMemo(
    () => Array.from(new Set(rooms.map((r) => r.floor))).sort((a, b) => a - b),
    [rooms],
  );
  const visibleRooms = useMemo(
    () => rooms.filter((r) => floorFilter === "ALL" || String(r.floor) === floorFilter),
    [rooms, floorFilter],
  );

  const occupiedBedsByRoom = useMemo(() => {
    const map = new Map<string, Set<number>>();
    for (const a of blockAllots) {
      const set = map.get(a.roomId) ?? new Set<number>();
      set.add(a.bedNo);
      map.set(a.roomId, set);
    }
    return map;
  }, [blockAllots]);

  const selectedRoom = rooms.find((r) => r.id === roomId) ?? null;
  const selectedRoomOccupied = selectedRoom ? (occupiedBedsByRoom.get(selectedRoom.id) ?? new Set<number>()) : new Set<number>();
  const vacantBedsForSelected = selectedRoom
    ? Array.from({ length: selectedRoom.beds }, (_, i) => i + 1).filter((b) => !selectedRoomOccupied.has(b))
    : [];

  const lookupMatches = useMemo(() => {
    const qText = studentQuery.trim().toLowerCase();
    if (qText.length < 2) return [];
    return (allAllotsQ.data?.allotments ?? [])
      .filter((a) => !collegeId || a.collegeId === collegeId)
      .filter((a) => `${a.name} ${a.regdNo}`.toLowerCase().includes(qText))
      .slice(0, 6);
  }, [allAllotsQ.data, studentQuery, collegeId]);

  const handleTypeChange = (next: HostelTempAllocationType) => {
    setAllocationType(next);
    if (next === "TRANSIT") {
      setCheckOutDate(checkInDate);
      setCheckOutTime(addHoursIst(checkInDate, checkInTime, 2).time);
      setGuestCount("2");
      setPurposeOption("Campus Visit");
      setCustomPurpose("");
    } else {
      setCheckOutDate(addHoursIst(checkInDate, "00:00", 24).date);
      setCheckOutTime("18:00");
      setGuestCount("1");
      setPurposeOption("Placement / Interview");
      setCustomPurpose("");
    }
  };

  async function submit() {
    const finalPurpose = purposeOption === "Other" ? customPurpose.trim() : purposeOption;
    if (!finalPurpose) {
      toast({ title: "Enter the custom reason / purpose.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await api("/api/hostel/temp-allocations", "POST", {
        allocationType,
        roomSource,
        blockId: roomSource === "HOSTEL_ROOM" ? blockId : "",
        roomId: roomSource === "HOSTEL_ROOM" ? roomId : "",
        roomNo: roomSource === "GUEST_ROOM" ? manualRoomNo : "",
        bedNo: roomSource === "HOSTEL_ROOM" && bedNo && bedNo !== "WHOLE" ? Number(bedNo) : null,
        collegeId,
        studentId,
        studentName: allocationType === "TRANSIT" ? studentName : (studentName || occupantName),
        studentRegdNo,
        occupantName,
        relationship: allocationType === "TRANSIT" ? relationship : "",
        mobile,
        email,
        idProofType,
        idProofNumber,
        guestCount: Number(guestCount) || 1,
        address,
        purpose: finalPurpose,
        checkInDate,
        checkInTime,
        checkOutDate,
        checkOutTime,
        feeAmount,
        feeStatus,
        paymentMode,
        feeReceiptNo,
        remarks,
      });
      toast({
        title: allocationType === "TRANSIT"
          ? "Transit room allocated."
          : "Temporary room allocated.",
      });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {allocationType === "TRANSIT" ? "Allocate Transit Room (Parents)" : "Allocate Temporary Room (Student Stay)"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Type Toggle */}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={allocationType === "TRANSIT" ? "default" : "outline"}
              onClick={() => handleTypeChange("TRANSIT")}
            >
              Transit Room (Parents)
            </Button>
            <Button
              type="button"
              size="sm"
              variant={allocationType === "TEMPORARY" ? "default" : "outline"}
              onClick={() => handleTypeChange("TEMPORARY")}
            >
              Temporary Allocation (Student Return Stay)
            </Button>
          </div>

          {/* Room Assignment */}
          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Room Assignment *</p>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={roomSource === "HOSTEL_ROOM" ? "default" : "outline"}
                  className="h-7 px-2.5 text-xs"
                  disabled={!blocks.length}
                  onClick={() => setRoomSource("HOSTEL_ROOM")}
                >
                  Hostel Block Room
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={roomSource === "GUEST_ROOM" ? "default" : "outline"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setRoomSource("GUEST_ROOM")}
                >
                  Guest / Transit Room
                </Button>
              </div>
            </div>

            {roomSource === "HOSTEL_ROOM" ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <Label className="text-xs">Hostel Block *</Label>
                    <Select value={blockId} onValueChange={(v) => { setBlockId(v); setFloorFilter("ALL"); setRoomId(""); setBedNo(""); }}>
                      <SelectTrigger className="h-9 bg-background"><SelectValue placeholder="Select block" /></SelectTrigger>
                      <SelectContent>
                        {blocks.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Floor</Label>
                    <Select value={floorFilter} onValueChange={(v) => { setFloorFilter(v); setRoomId(""); setBedNo(""); }}>
                      <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Floors</SelectItem>
                        {floors.map((f) => (
                          <SelectItem key={f} value={String(f)}>{f === 0 ? "Ground Floor" : `Floor ${f}`}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Room *</Label>
                    <Select
                      value={roomId}
                      onValueChange={(v) => {
                        setRoomId(v);
                        const occ = occupiedBedsByRoom.get(v);
                        const rm = rooms.find((r) => r.id === v);
                        if (rm && occ && occ.size > 0) {
                          const firstFree = Array.from({ length: rm.beds }, (_, i) => i + 1).find((b) => !occ.has(b));
                          setBedNo(firstFree ? String(firstFree) : "");
                        } else {
                          setBedNo("WHOLE");
                        }
                      }}
                    >
                      <SelectTrigger className="h-9 bg-background"><SelectValue placeholder="Select room" /></SelectTrigger>
                      <SelectContent>
                        {visibleRooms.map((r) => {
                          const occCount = occupiedBedsByRoom.get(r.id)?.size ?? 0;
                          const freeCount = Math.max(0, r.beds - occCount);
                          return (
                            <SelectItem key={r.id} value={r.id} disabled={freeCount === 0}>
                              Room {r.roomNo} · {r.ac ? "AC" : "Non-AC"} · {freeCount}/{r.beds} free
                            </SelectItem>
                          );
                        })}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {selectedRoom && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                    <div className="space-y-1">
                      <Label className="text-xs">Bed Allocation</Label>
                      <Select value={bedNo || "WHOLE"} onValueChange={setBedNo}>
                        <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {selectedRoomOccupied.size === 0 && (
                            <SelectItem value="WHOLE">Entire Room ({selectedRoom.beds} beds vacant)</SelectItem>
                          )}
                          {vacantBedsForSelected.map((b) => (
                            <SelectItem key={b} value={String(b)}>Bed {b} (Vacant)</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <p className="text-[11px] text-muted-foreground sm:pt-4">
                      Assigned hostel room details will be visible to the block&apos;s Warden and Administration.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <Label className="text-xs">Guest / Transit Room Name or Number *</Label>
                <Input
                  value={manualRoomNo}
                  onChange={(e) => setManualRoomNo(e.target.value)}
                  placeholder="e.g. Guest Room 1, Main Block Transit Suite"
                />
              </div>
            )}
          </div>

          {/* Occupant & Student Details */}
          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {allocationType === "TRANSIT" ? "Parent / Visitor & Student Details" : "Visiting Student Details"}
            </p>

            {/* Quick Student Lookup */}
            <div className="space-y-1.5">
              <Label className="text-xs">Quick Find Student (Optional — auto-fills name &amp; Regd. No)</Label>
              <Input
                value={studentQuery}
                onChange={(e) => setStudentQuery(e.target.value)}
                placeholder="Type student name or Regd. No (2+ characters)..."
                className="h-9 bg-background"
              />
              {lookupMatches.length > 0 && (
                <div className="rounded-lg border bg-background divide-y max-h-32 overflow-y-auto">
                  {lookupMatches.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-accent flex items-center justify-between"
                      onClick={() => {
                        setCollegeId(m.collegeId);
                        setStudentId(m.studentId);
                        setStudentName(m.name);
                        setStudentRegdNo(m.regdNo);
                        if (allocationType === "TEMPORARY" && !occupantName) setOccupantName(m.name);
                        setStudentQuery("");
                      }}
                    >
                      <span className="font-medium">{m.name} ({m.regdNo})</span>
                      <Badge variant="outline" className="text-[10px]">Room Link</Badge>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">
                  {allocationType === "TRANSIT" ? "Parent / Visitor Name *" : "Visiting Student Name *"}
                </Label>
                <Input
                  value={occupantName}
                  onChange={(e) => setOccupantName(e.target.value)}
                  placeholder={allocationType === "TRANSIT" ? "e.g. Ramesh Kumar" : "e.g. Sai Kiran"}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Mobile Number *</Label>
                <Input
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="10-digit mobile number"
                />
              </div>
            </div>

            {allocationType === "TRANSIT" ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Relationship</Label>
                  <Select value={relationship} onValueChange={setRelationship}>
                    <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {RELATIONSHIPS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Student Name *</Label>
                  <Input
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="Whose parent is visiting"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Student Regd. No</Label>
                  <Input
                    value={studentRegdNo}
                    onChange={(e) => setStudentRegdNo(e.target.value)}
                    placeholder="e.g. 24A91A0501"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Student Regd. No / Roll No</Label>
                  <Input
                    value={studentRegdNo}
                    onChange={(e) => setStudentRegdNo(e.target.value)}
                    placeholder="e.g. 22A91A0501"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">College (optional)</Label>
                  <Select value={collegeId || "__NONE__"} onValueChange={(v) => setCollegeId(v === "__NONE__" ? "" : v)}>
                    <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__NONE__">Select / External</SelectItem>
                      {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">ID Proof Type</Label>
                <Select value={idProofType} onValueChange={setIdProofType}>
                  <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ID_PROOFS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">ID Proof Number</Label>
                <Input value={idProofNumber} onChange={(e) => setIdProofNumber(e.target.value)} placeholder="ID number" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">No. of Guests</Label>
                <Input type="number" min={1} max={20} value={guestCount} onChange={(e) => setGuestCount(e.target.value)} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Email (optional)</Label>
                <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email address" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Address / Place (optional)</Label>
                <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="City / Village / Address" />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Purpose / Reason for Allocation *</Label>
              <div className="flex flex-wrap gap-1.5">
                {(allocationType === "TRANSIT" ? TRANSIT_REASONS : TEMP_REASONS).map((reason) => (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => setPurposeOption(reason)}
                    className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                      purposeOption === reason ? "border-primary bg-primary/10 text-primary font-medium" : "bg-background text-muted-foreground hover:bg-accent"
                    }`}
                  >
                    {reason}
                  </button>
                ))}
              </div>
              {purposeOption === "Other" && (
                <Input
                  value={customPurpose}
                  onChange={(e) => setCustomPurpose(e.target.value)}
                  placeholder="Enter reason (e.g. TCS interview, project demo, parent visit)"
                />
              )}
            </div>
          </div>

          {/* Dates & Times */}
          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Stay Duration *</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Check-In Date *</Label>
                <Input
                  type="date"
                  value={checkInDate}
                  onChange={(e) => setCheckInDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Check-In Time *</Label>
                <Input
                  type="time"
                  value={checkInTime}
                  onChange={(e) => setCheckInTime(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Check-Out Date *</Label>
                <Input type="date" min={checkInDate || undefined} value={checkOutDate} onChange={(e) => setCheckOutDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Check-Out Time *</Label>
                <Input type="time" value={checkOutTime} onChange={(e) => setCheckOutTime(e.target.value)} />
              </div>
            </div>
          </div>

          {/* Fee Entry Box */}
          <div className="rounded-xl border bg-muted/20 p-3.5 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Fee Details *</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">Fee Amount (₹) *</Label>
                <Input
                  type="number"
                  min={0}
                  step="1"
                  value={feeAmount}
                  onChange={(e) => setFeeAmount(e.target.value)}
                  placeholder="Enter amount (e.g. 200)"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Fee Status *</Label>
                <Select value={feeStatus} onValueChange={(v) => setFeeStatus(v as "PAID" | "PENDING")}>
                  <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PAID">Paid</SelectItem>
                    <SelectItem value="PENDING">Pending</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Payment Mode</Label>
                <Select value={paymentMode} onValueChange={setPaymentMode}>
                  <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAYMENT_MODES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Receipt / Txn Ref</Label>
                <Input value={feeReceiptNo} onChange={(e) => setFeeReceiptNo(e.target.value)} placeholder="Optional ref no" />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Remarks (optional)</Label>
              <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Any special instructions or handover notes." />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? "Allocating..." : "Confirm & Allocate Room"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditTempAllocationDialog({
  allocation: a,
  onClose,
  onSaved,
}: {
  allocation: HostelTempAllocation;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [checkOutDate, setCheckOutDate] = useState(a.checkOutDate);
  const [checkOutTime, setCheckOutTime] = useState(a.checkOutTime);
  const [feeAmount, setFeeAmount] = useState(String(a.feeAmount));
  const [feeStatus, setFeeStatus] = useState<"PAID" | "PENDING">(a.feeStatus);
  const [paymentMode, setPaymentMode] = useState(a.paymentMode ?? "Cash");
  const [feeReceiptNo, setFeeReceiptNo] = useState(a.feeReceiptNo ?? "");
  const [remarks, setRemarks] = useState(a.remarks ?? "");
  const [busy, setBusy] = useState(false);

  async function save(status?: "ACTIVE" | "COMPLETED" | "CANCELLED") {
    setBusy(true);
    try {
      await api(`/api/hostel/temp-allocations/${a.id}`, "PATCH", {
        ...(status ? { status } : {}),
        checkOutDate,
        checkOutTime,
        feeAmount: Number(feeAmount),
        feeStatus,
        paymentMode,
        feeReceiptNo,
        remarks,
      });
      toast({
        title: status === "CANCELLED"
          ? "Allocation cancelled."
          : status === "COMPLETED"
            ? "Checked out and completed."
            : "Allocation updated.",
      });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg">
        <DialogHeader><DialogTitle>Update Room Allocation — {a.occupantName}</DialogTitle></DialogHeader>
        <div className="space-y-3.5">
          <div className="rounded-lg border bg-muted/20 p-3 text-xs space-y-1">
            <p className="font-semibold text-sm">
              {a.roomSource === "HOSTEL_ROOM"
                ? `${a.blockName} · Room ${a.roomNo}${a.bedNo ? ` · Bed ${a.bedNo}` : ""}`
                : `Guest Room: ${a.roomNo}`}
            </p>
            <p className="text-muted-foreground">
              Check-In: {fmtDateShort(a.checkInDate)} {fmtTime12(a.checkInTime)}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Check-Out Date *</Label>
              <Input type="date" value={checkOutDate} onChange={(e) => setCheckOutDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Check-Out Time *</Label>
              <Input type="time" value={checkOutTime} onChange={(e) => setCheckOutTime(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Fee Amount (₹) *</Label>
              <Input type="number" min={0} step="1" value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Fee Status *</Label>
              <Select value={feeStatus} onValueChange={(v) => setFeeStatus(v as "PAID" | "PENDING")}>
                <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="PAID">Paid</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Payment Mode</Label>
              <Select value={paymentMode} onValueChange={setPaymentMode}>
                <SelectTrigger className="h-9 bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_MODES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Receipt / Txn Ref</Label>
              <Input value={feeReceiptNo} onChange={(e) => setFeeReceiptNo(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Remarks</Label>
            <Textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>

          <div className="flex flex-wrap justify-between gap-2 pt-1">
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => save("CANCELLED")}>
              <XCircle className="h-3.5 w-3.5 mr-1" />
              Cancel Allocation
            </Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={busy} onClick={() => save("COMPLETED")}>
                <LogOut className="h-3.5 w-3.5 mr-1" />
                Check Out
              </Button>
              <Button disabled={busy} onClick={() => save()}>
                {busy ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TempAllocationDetailsDialog({
  allocation: a,
  onClose,
}: {
  allocation: HostelTempAllocation;
  onClose: () => void;
}) {
  const isTransit = a.allocationType === "TRANSIT";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="pr-6">{a.occupantName}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={isTransit ? "secondary" : "default"}>
              {isTransit ? "Transit Room (Parent)" : "Temporary Allocation (Student)"}
            </Badge>
            <Badge variant="outline">
              {a.roomSource === "HOSTEL_ROOM"
                ? `${a.blockName} · Room ${a.roomNo}${a.bedNo ? ` · Bed ${a.bedNo}` : ""}`
                : `Guest Room: ${a.roomNo}`}
            </Badge>
            {a.status === "ACTIVE" ? (
              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">Active</Badge>
            ) : a.status === "COMPLETED" ? (
              <Badge variant="outline">Checked Out</Badge>
            ) : (
              <Badge variant="destructive">Cancelled</Badge>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl border bg-muted/20 p-3 text-xs">
            <div>
              <p className="text-muted-foreground">Check-In</p>
              <p className="font-semibold text-sm mt-0.5">{fmtDateShort(a.checkInDate)} · {fmtTime12(a.checkInTime)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Check-Out</p>
              <p className="font-semibold text-sm mt-0.5">{fmtDateShort(a.checkOutDate)} · {fmtTime12(a.checkOutTime)}</p>
            </div>
          </div>

          <div className="rounded-xl border bg-muted/20 p-3 space-y-2 text-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Visitor / Student Details</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <p><span className="text-muted-foreground">Name:</span> <strong>{a.occupantName}</strong></p>
              {a.relationship && <p><span className="text-muted-foreground">Relationship:</span> <strong>{a.relationship}</strong></p>}
              <p><span className="text-muted-foreground">Mobile:</span> <strong>{a.mobile}</strong></p>
              {a.email && <p><span className="text-muted-foreground">Email:</span> <strong>{a.email}</strong></p>}
              {a.studentName && <p><span className="text-muted-foreground">Student:</span> <strong>{a.studentName}</strong></p>}
              {a.studentRegdNo && <p><span className="text-muted-foreground">Regd. No:</span> <strong>{a.studentRegdNo}</strong></p>}
              {a.collegeName && <p><span className="text-muted-foreground">College:</span> <strong>{a.collegeName}</strong></p>}
              <p><span className="text-muted-foreground">Guests:</span> <strong>{a.guestCount}</strong></p>
              {(a.idProofType || a.idProofNumber) && (
                <p><span className="text-muted-foreground">ID Proof:</span> <strong>{[a.idProofType, a.idProofNumber].filter(Boolean).join(" — ")}</strong></p>
              )}
              {a.address && <p className="sm:col-span-2"><span className="text-muted-foreground">Address:</span> <strong>{a.address}</strong></p>}
            </div>
          </div>

          <div className="rounded-xl border bg-muted/20 p-3 space-y-1 text-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Purpose &amp; Remarks</p>
            <p className="text-sm">{a.purpose}</p>
            {a.remarks && <p className="text-xs text-muted-foreground pt-1">Remarks: {a.remarks}</p>}
          </div>

          <div className="rounded-xl border bg-muted/20 p-3 space-y-1.5 text-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Fee &amp; Payment</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{fmtRupees(a.feeAmount)}</p>
              <Badge
                variant={a.feeStatus === "PAID" ? "outline" : "destructive"}
                className={a.feeStatus === "PAID" ? "border-emerald-500/60 text-emerald-700 dark:text-emerald-400" : undefined}
              >
                {a.feeStatus}
              </Badge>
            </div>
            {(a.paymentMode || a.feeReceiptNo) && (
              <p className="text-muted-foreground">
                {[a.paymentMode ? `Mode: ${a.paymentMode}` : "", a.feeReceiptNo ? `Ref: ${a.feeReceiptNo}` : ""].filter(Boolean).join(" · ")}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>Allocated by {a.allocatedByName}</span>
            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> {fmtDateShort(a.checkInDate)}</span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
