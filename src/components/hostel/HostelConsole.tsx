"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Camera, CheckCircle2, ChevronDown, Download, Pencil, Plus, Shield, Trash2, Upload, UploadCloud, Users, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CameraCaptureModal } from "@/components/shared/CameraCaptureModal";
import { PageHeader } from "@/components/shared/PageHeader";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { HostelAllotment, HostelRep, HostelRoom } from "@/types/hostel";
import type { BlockSummary } from "@/lib/hostel/server";
import { blockGenderOf, HOSTEL_ATTENDANCE_ENABLED, MAX_BEDS_PER_ROOM, MAX_FLOORS, roomNumbersForFloor } from "@/lib/hostel/rules";
import { AllotmentExcelImport, RoomExcelImport } from "./HostelBulkImport";
import { BlockGeofenceDialog } from "./BlockGeofenceDialog";
import { CaretakersTab } from "./CaretakersTab";
import { HostelAttendanceTab } from "./HostelAttendanceTab";
import { AssetManagementTab } from "./AssetManagementTab";
import { IncidentReportsTab } from "./IncidentReportsTab";
import { AcademicYearsTab } from "./AcademicYearsTab";
import { RepMeetingsTab } from "./RepMeetingsTab";
import { TempAllocationsTab } from "./TempAllocationsTab";
import { HostelOverviewPanel, type OverviewPayload } from "./HostelOverviewPanel";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";

export type HostelMode = "admin" | "dcw" | "warden";
export type HostelTab = "overview" | "rooms" | "academic" | "allot" | "transit" | "caretakers" | "assets" | "incidents" | "attendance" | "wardens" | "reps" | "rep-meetings";
type Warden = {
  uid: string;
  name: string;
  email: string;
  mobile: string;
  isActive: boolean;
  blockIds: string[];
  photoUrl?: string;
  fatherName?: string;
  aadhaar?: string;
  dateOfJoining?: string;
  address?: string;
  spouseGuardianName?: string;
  spouseGuardianPhone?: string;
};
type Pick = { id: string; name: string; regdNo: string; gender: string; course: string; year: number | null; department: string };

const detailBase = (mode: HostelMode) =>
  mode === "admin" ? "/administration/hostel/students" : mode === "dcw" ? "/deputy-chief-warden/students" : "/warden/students";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

export function HostelConsole({
  title,
  description,
  mode,
  section,
  sections,
}: {
  title?: string;
  description?: string;
  mode: HostelMode;
  section?: HostelTab;
  sections?: HostelTab[];
}) {
  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["hostel"] }); };

  const allTabs: [HostelTab, string][] = [
    ["overview", "Overview"],
    ["rooms", "Blocks & Rooms"],
    ["academic", "Academic Dates"],
    ["allot", "Allot Students"],
    ["transit", "Transit & Temp Rooms"],
    ...(HOSTEL_ATTENDANCE_ENABLED ? ([["attendance", "Attendance"]] as [HostelTab, string][]) : []),
    ["assets", "Asset Management"],
    ["incidents", "Incident Reports"],
    ...(mode !== "warden" ? ([["wardens", "Wardens"]] as [HostelTab, string][]) : []),
    ["reps", "Hostel Representatives"],
    ["caretakers", "Caretakers & Ayahs"],
    ["rep-meetings", "HR Meetings"],
  ];

  const allowedKeys = section ? [section] : sections?.length ? sections : null;
  const tabs = allowedKeys ? allTabs.filter(([k]) => allowedKeys.includes(k)) : allTabs;
  const searchParams = useSearchParams();
  const urlTab = searchParams.get("tab") as HostelTab | null;
  const [pickedTab, setTab] = useState<HostelTab>(
    urlTab && tabs.some(([k]) => k === urlTab) ? urlTab : (tabs[0]?.[0] ?? "overview"),
  );
  const [prevUrlTab, setPrevUrlTab] = useState(urlTab);
  if (urlTab !== prevUrlTab) {
    setPrevUrlTab(urlTab);
    if (urlTab && tabs.some(([k]) => k === urlTab)) setTab(urlTab);
  }
  const tab = tabs.some(([k]) => k === pickedTab) ? pickedTab : (tabs[0]?.[0] ?? "overview");
  const [importOpen, setImportOpen] = useState(false);
  const [allotImportOpen, setAllotImportOpen] = useState(false);
  const [showAllot, setShowAllot] = useState(false);
  const [assignHrOpen, setAssignHrOpen] = useState(false);
  const [writeIncidentOpen, setWriteIncidentOpen] = useState(false);
  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [assetRequestOpen, setAssetRequestOpen] = useState(false);
  const incidentDownloadRef = useRef<(() => void) | null>(null);
  const [incidentExport, setIncidentExport] = useState<{ count: number; downloading: boolean }>({ count: 0, downloading: false });
  const handleIncidentExportChange = useCallback((next: { count: number; downloading: boolean }) => {
    setIncidentExport((prev) => (prev.count === next.count && prev.downloading === next.downloading ? prev : next));
  }, []);

  const overview = useQuery({ queryKey: ["hostel", "overview"], queryFn: () => api<OverviewPayload>("/api/hostel/overview") });
  const needColleges =
    tab === "allot" ||
    tab === "rooms" ||
    tab === "academic" ||
    tab === "transit" ||
    tab === "incidents" ||
    tab === "reps" ||
    showAllot ||
    Object.keys(overview.data?.byCollege ?? {}).length > 0;
  const colleges = useQuery({
    queryKey: ["hostel", "colleges"],
    enabled: needColleges,
    queryFn: () => api<{ colleges: { id: string; name: string }[] }>("/api/hostel/colleges"),
  });
  const blocks = overview.data?.blocks ?? [];
  const collegeName = (id: string) => colleges.data?.colleges.find((c) => c.id === id)?.name ?? id;

  return (
    <div>
      {title && (
        <PageHeader
          title={title}
          description={description}
          actions={
            mode === "admin" && tab === "rooms" && !showAllot ? (
              <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4 mr-1.5" />
                Import Excel / CSV
              </Button>
            ) : tab === "allot" || (tab === "rooms" && showAllot) ? (
              <Button size="sm" variant="outline" onClick={() => setAllotImportOpen(true)}>
                <Upload className="h-4 w-4 mr-1.5" />
                Import Excel / CSV
              </Button>
            ) : tab === "reps" ? (
              <Button size="sm" onClick={() => setAssignHrOpen(true)}>
                <Plus className="h-4 w-4 mr-1.5" />
                Assign HR
              </Button>
            ) : tab === "assets" && (mode === "warden" || mode === "dcw") ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" disabled={!blocks.length} onClick={() => setAssetRequestOpen(true)}>
                  Raise Asset Request
                </Button>
                <Button size="sm" disabled={!blocks.length} onClick={() => setAddAssetOpen(true)}>
                  <Plus className="h-4 w-4 mr-1.5" />
                  Add Asset
                </Button>
              </div>
            ) : tab === "incidents" ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={incidentExport.count === 0 || incidentExport.downloading}
                  onClick={() => incidentDownloadRef.current?.()}
                >
                  <Download className="h-4 w-4 mr-1.5" />
                  {incidentExport.downloading ? "Downloading..." : "Download Report"}
                </Button>
                {mode === "dcw" && (
                  <Button size="sm" onClick={() => setWriteIncidentOpen(true)}>
                    <Plus className="h-4 w-4 mr-1.5" />
                    Write Incident Report
                  </Button>
                )}
              </div>
            ) : undefined
          }
        />
      )}
      <div className="space-y-5">
        {tabs.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {tabs.map(([k, label]) => (
              <Button key={k} size="sm" variant={tab === k ? "default" : "outline"} onClick={() => { setTab(k); setShowAllot(false); setAssignHrOpen(false); setWriteIncidentOpen(false); setAddAssetOpen(false); setAssetRequestOpen(false); }}>{label}</Button>
            ))}
          </div>
        )}
        {overview.isError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <span>{overview.error instanceof Error ? overview.error.message : "Unable to load hostel overview."}</span>
            <Button size="sm" variant="outline" onClick={() => overview.refetch()}>Retry</Button>
          </div>
        )}
        {tab === "overview" && (
          <HostelOverviewPanel
            mode={mode}
            data={overview.data}
            isLoading={overview.isLoading}
            isError={overview.isError}
            collegeName={collegeName}
            onOpenRooms={tabs.some(([k]) => k === "rooms") ? () => setTab("rooms") : undefined}
            onOpenAcademic={tabs.some(([k]) => k === "academic") ? () => setTab("academic") : undefined}
          />
        )}
        {tab === "academic" && (
          <AcademicYearsTab mode={mode} colleges={colleges.data?.colleges ?? []} blocks={blocks} />
        )}
        {tab === "rooms" && (
          <RoomsTab
            mode={mode}
            blocks={blocks}
            colleges={colleges.data?.colleges ?? []}
            collegeName={collegeName}
            onChange={refresh}
            importOpen={importOpen}
            onImportOpenChange={setImportOpen}
            allotImportOpen={allotImportOpen}
            onAllotImportOpenChange={setAllotImportOpen}
            showAllot={showAllot}
            onShowAllotChange={setShowAllot}
          />
        )}
        {tab === "allot" && (
          <AllotTab
            mode={mode}
            blocks={blocks}
            colleges={colleges.data?.colleges ?? []}
            onChange={refresh}
            importOpen={allotImportOpen}
            onImportOpenChange={setAllotImportOpen}
          />
        )}
        {HOSTEL_ATTENDANCE_ENABLED && tab === "attendance" && <HostelAttendanceTab mode={mode} blocks={blocks} detailBase={detailBase(mode)} />}
        {tab === "caretakers" && <CaretakersTab mode={mode} blocks={blocks} />}
        {tab === "assets" && (
          <AssetManagementTab
            mode={mode}
            blocks={blocks}
            addOpen={addAssetOpen}
            onAddOpenChange={setAddAssetOpen}
            requestOpen={assetRequestOpen}
            onRequestOpenChange={setAssetRequestOpen}
          />
        )}
        {tab === "incidents" && (
          <IncidentReportsTab
            mode={mode}
            blocks={blocks}
            colleges={colleges.data?.colleges ?? []}
            detailBase={detailBase(mode)}
            writeOpen={writeIncidentOpen}
            onWriteOpenChange={setWriteIncidentOpen}
            downloadTriggerRef={incidentDownloadRef}
            onExportStateChange={handleIncidentExportChange}
          />
        )}
        {tab === "wardens" && mode !== "warden" && <WardensTab mode={mode} blocks={blocks} onChange={refresh} />}
        {tab === "reps" && (
          <RepsTab
            mode={mode}
            blocks={blocks}
            colleges={colleges.data?.colleges ?? []}
            collegeName={collegeName}
            onChange={refresh}
            assignOpen={assignHrOpen}
            onAssignOpenChange={setAssignHrOpen}
          />
        )}
        {tab === "rep-meetings" && <RepMeetingsTab mode={mode} blocks={blocks} />}
        {tab === "transit" && (
          <TempAllocationsTab
            mode={mode}
            blocks={blocks}
            colleges={colleges.data?.colleges ?? []}
          />
        )}
      </div>
    </div>
  );
}

function CollegeChecklistPicker({
  colleges,
  value,
  onChange,
  insideDialog = false,
  id = "block-assigned-colleges",
}: {
  colleges: { id: string; name: string }[];
  value: string[];
  onChange: (next: string[]) => void;
  insideDialog?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selectedSet = new Set(value);
  const allSelected = colleges.length > 0 && colleges.every((c) => selectedSet.has(c.id));
  const toggleOne = (cid: string, checked: boolean) => {
    onChange(checked ? (selectedSet.has(cid) ? value : [...value, cid]) : value.filter((x) => x !== cid));
  };
  const toggleAll = () => {
    onChange(allSelected ? [] : colleges.map((c) => c.id));
  };

  const term = search.trim().toLowerCase();
  const visibleColleges = colleges.filter((c) => !term || c.name.toLowerCase().includes(term));

  const triggerText =
    value.length === 0
      ? "Select Colleges"
      : value.length === 1
        ? colleges.find((c) => c.id === value[0])?.name ?? "1 college selected"
        : allSelected
          ? `All Colleges (${value.length})`
          : `${value.length} colleges selected`;

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">Assigned Colleges</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            aria-expanded={open}
            className="flex h-9 w-full items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background hover:bg-muted/30 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          >
            <span className={value.length === 0 ? "text-muted-foreground truncate" : "text-foreground truncate"}>
              {triggerText}
            </span>
            <ChevronDown className={`h-4 w-4 opacity-50 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          portal={!insideDialog}
          className="w-[var(--radix-popover-trigger-width)] min-w-[260px] p-2 space-y-2"
        >
          {colleges.length > 4 && (
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter colleges..."
              className="h-8 text-xs"
            />
          )}
          <div className="flex items-center justify-between gap-2 border-b pb-1.5 px-1 text-xs">
            <span className="text-muted-foreground">{value.length} selected</span>
            <button type="button" onClick={toggleAll} className="font-medium text-primary hover:underline">
              {allSelected ? "Clear All" : "Select All"}
            </button>
          </div>
          {visibleColleges.length > 0 ? (
            <div className="max-h-52 overflow-y-auto space-y-0.5">
              {visibleColleges.map((c) => {
                const checked = selectedSet.has(c.id);
                return (
                  <label
                    key={c.id}
                    className="flex items-center gap-2 rounded px-2 py-1.5 text-xs cursor-pointer hover:bg-accent"
                  >
                    <Checkbox checked={checked} onCheckedChange={(ok) => toggleOne(c.id, ok === true)} />
                    <span className="truncate font-medium">{c.name}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="px-2 py-3 text-xs text-muted-foreground text-center">No colleges match.</p>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

async function postRoomsInBatches(
  blockId: string,
  rooms: { floor: number; roomNo: string; ac: boolean; beds: number }[],
) {
  for (let i = 0; i < rooms.length; i += 100) {
    await api("/api/hostel/rooms", "POST", { blockId, rooms: rooms.slice(i, i + 100) });
  }
}

function nextStartForFloor(floor: number, existingRooms: HostelRoom[]): number {
  const prefix = floor === 0 ? "G" : String(floor);
  let max = 0;
  for (const r of existingRooms) {
    if (r.floor !== floor) continue;
    const upper = r.roomNo.toUpperCase();
    if (!upper.startsWith(prefix)) continue;
    const tail = upper.slice(prefix.length);
    if (/^\d+$/.test(tail)) max = Math.max(max, Number(tail));
  }
  return max + 1;
}

function RoomsTab({
  mode,
  blocks,
  colleges,
  collegeName,
  onChange,
  importOpen,
  onImportOpenChange,
  allotImportOpen,
  onAllotImportOpenChange,
  showAllot,
  onShowAllotChange,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
  collegeName: (id: string) => string;
  onChange: () => void;
  importOpen: boolean;
  onImportOpenChange: (open: boolean) => void;
  allotImportOpen: boolean;
  onAllotImportOpenChange: (open: boolean) => void;
  showAllot: boolean;
  onShowAllotChange: (open: boolean) => void;
}) {
  const canBuild = mode === "admin";
  const [blockId, setBlockId] = useState("");
  const current = blocks.find((b) => b.id === blockId) ?? blocks[0];
  const rooms = useQuery({ queryKey: ["hostel", "rooms", current?.id], enabled: !!current, queryFn: () => api<{ rooms: HostelRoom[] }>(`/api/hostel/rooms?blockId=${current!.id}`) });
  const allots = useQuery({ queryKey: ["hostel", "allots", current?.id], enabled: !!current, queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?blockId=${current!.id}`) });
  const [showAddBlock, setShowAddBlock] = useState(false);
  const [nb, setNb] = useState({ name: "", code: "", gender: "BOYS", area: "", floors: "4", roomsPerFloor: "10", beds: "4", collegeIds: [] as string[] });
  const [addingBlock, setAddingBlock] = useState(false);
  const [blockEditOpen, setBlockEditOpen] = useState(false);
  const [blockEditForm, setBlockEditForm] = useState({ name: "", floors: "1", area: "", collegeIds: [] as string[] });
  const [savingBlock, setSavingBlock] = useState(false);
  const [fill, setFill] = useState({ target: "AUTO", count: "10", beds: "4" });
  const [addingRooms, setAddingRooms] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [floorFilter, setFloorFilter] = useState("0");
  const [bulkEdit, setBulkEdit] = useState(false);
  const [editAction, setEditAction] = useState<"MODIFY" | "ADD">("MODIFY");
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [bulkBeds, setBulkBeds] = useState("4");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [activeRoom, setActiveRoom] = useState<HostelRoom | null>(null);
  const [geoOpen, setGeoOpen] = useState(false);
  const done = () => { onChange(); };

  const allRooms = rooms.data?.rooms ?? [];
  const hasRooms = blocks.some((b) => b.rooms > 0) || allRooms.length > 0;
  const byFloor = new Map<number, HostelRoom[]>();
  for (const r of allRooms) byFloor.set(r.floor, [...(byFloor.get(r.floor) ?? []), r]);
  const sortedFloors = [...byFloor.keys()].sort((a, b) => a - b);
  const activeFloorFilter =
    floorFilter === "ALL"
      ? "ALL"
      : sortedFloors.includes(Number(floorFilter))
        ? floorFilter
        : String(sortedFloors[0] ?? "0");
  const visibleFloors =
    activeFloorFilter === "ALL"
      ? sortedFloors
      : sortedFloors.filter((f) => String(f) === activeFloorFilter);
  const visibleRooms = visibleFloors.flatMap((f) => byFloor.get(f) ?? []);

  const visibleRoomIdSet = new Set(visibleRooms.map((r) => r.id));
  const selectedSet = new Set(selectedIds.filter((id) => visibleRoomIdSet.has(id)));
  const selectedList = [...selectedSet];
  const selectedRooms = visibleRooms.filter((r) => selectedSet.has(r.id));
  const canSetAc = selectedRooms.some((r) => !r.ac);
  const canSetNonAc = selectedRooms.some((r) => r.ac);
  const hasAcRooms = visibleRooms.some((r) => r.ac);
  const hasNonAcRooms = visibleRooms.some((r) => !r.ac);

  const filled = (roomId: string) => (allots.data?.allotments ?? []).filter((a) => a.roomId === roomId).length;

  const totalFloors = current?.floors ?? 0;
  const emptyFloors = Array.from({ length: totalFloors }, (_, i) => i).filter((f) => !byFloor.has(f));
  const effectiveTarget =
    fill.target === "AUTO"
      ? (emptyFloors.length > 0 && emptyFloors.length < totalFloors ? "EMPTY" : "ALL")
      : fill.target;
  const targetFloors =
    effectiveTarget === "ALL"
      ? Array.from({ length: totalFloors }, (_, i) => i)
      : effectiveTarget === "EMPTY"
        ? emptyFloors
        : [Math.min(Math.max(0, Number(effectiveTarget) || 0), Math.max(0, totalFloors - 1))];

  const countNum = Math.trunc(Number(fill.count));
  const defaultBedsNum = Math.trunc(Number(fill.beds));
  const validPlan =
    !!current &&
    targetFloors.length > 0 &&
    Number.isInteger(countNum) && countNum >= 1 && countNum <= 100 &&
    Number.isInteger(defaultBedsNum) && defaultBedsNum >= 1 && defaultBedsNum <= MAX_BEDS_PER_ROOM;

  const roomsToAdd = validPlan
    ? targetFloors.flatMap((f) =>
        roomNumbersForFloor(f, countNum, nextStartForFloor(f, allRooms)).map((roomNo) => ({
          floor: f,
          roomNo,
          ac: false,
          beds: defaultBedsNum,
        })),
      )
    : [];

  const toggleSelect = (roomId: string) => {
    setSelectedIds((prev) => {
      const clean = prev.filter((id) => visibleRoomIdSet.has(id));
      return clean.includes(roomId) ? clean.filter((id) => id !== roomId) : [...clean, roomId];
    });
  };

  const toggleFloorSelect = (floorRooms: HostelRoom[]) => {
    const floorIds = floorRooms.map((r) => r.id);
    const allSelected = floorIds.every((id) => selectedSet.has(id));
    setSelectedIds((prev) => {
      const clean = new Set(prev.filter((id) => visibleRoomIdSet.has(id)));
      if (allSelected) {
        for (const id of floorIds) clean.delete(id);
      } else {
        for (const id of floorIds) clean.add(id);
      }
      return [...clean];
    });
  };

  const toggleSelectAll = () => {
    if (selectedSet.size === visibleRooms.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(visibleRooms.map((r) => r.id));
    }
  };

  const handleAddBlock = async () => {
    const floorsNum = Math.trunc(Number(nb.floors));
    const roomsPerFloor = nb.roomsPerFloor.trim() === "" ? 0 : Math.trunc(Number(nb.roomsPerFloor));
    const bedsNum = Math.trunc(Number(nb.beds));
    if (!Number.isInteger(floorsNum) || floorsNum < 1 || floorsNum > MAX_FLOORS) {
      toast({ title: `Enter floors between 1 and ${MAX_FLOORS}.`, variant: "destructive" });
      return;
    }
    if (!Number.isInteger(roomsPerFloor) || roomsPerFloor < 0 || roomsPerFloor > 100) {
      toast({ title: "Enter rooms per floor between 0 and 100.", variant: "destructive" });
      return;
    }
    if (roomsPerFloor > 0 && (!Number.isInteger(bedsNum) || bedsNum < 1 || bedsNum > MAX_BEDS_PER_ROOM)) {
      toast({ title: `Enter beds per room between 1 and ${MAX_BEDS_PER_ROOM}.`, variant: "destructive" });
      return;
    }
    setAddingBlock(true);
    try {
      const res = await api<{ block: { id: string } }>("/api/hostel/blocks", "POST", {
        name: nb.name,
        code: nb.code,
        gender: nb.gender,
        area: nb.area,
        floors: floorsNum,
        collegeIds: nb.collegeIds,
      });
      if (roomsPerFloor > 0) {
        const generated = Array.from({ length: floorsNum }, (_, f) =>
          roomNumbersForFloor(f, roomsPerFloor, 1).map((roomNo) => ({
            floor: f,
            roomNo,
            ac: false,
            beds: bedsNum,
          })),
        ).flat();
        await postRoomsInBatches(res.block.id, generated);
        toast({ title: `Block added with ${generated.length} rooms across ${floorsNum} floor${floorsNum === 1 ? "" : "s"}.` });
      } else {
        toast({ title: "Block added." });
      }
      setNb({ ...nb, name: "", code: "", area: "", collegeIds: [] });
      setBlockId(res.block.id);
      setShowAddBlock(false);
      setSelectedIds([]);
      setBulkEdit(false);
      setEditAction("MODIFY");
      setBlockEditOpen(false);
      done();
    } catch (e) {
      fail(e);
    } finally {
      setAddingBlock(false);
    }
  };

  const openBlockEdit = () => {
    if (!current) return;
    setBlockEditForm({
      name: current.name,
      floors: String(current.floors),
      area: current.area ?? "",
      collegeIds: [...(current.collegeIds ?? [])],
    });
    setBlockEditOpen(true);
  };

  const handleSaveBlockEdit = async () => {
    if (!current) return;
    const trimmedName = blockEditForm.name.trim().replace(/\s+/g, " ");
    if (!trimmedName) {
      toast({ title: "Enter the block name.", variant: "destructive" });
      return;
    }
    const floorsNum = Math.trunc(Number(blockEditForm.floors));
    if (!Number.isInteger(floorsNum) || floorsNum < 1 || floorsNum > MAX_FLOORS) {
      toast({ title: `Enter floors between 1 and ${MAX_FLOORS}.`, variant: "destructive" });
      return;
    }
    const patch: Record<string, unknown> = {};
    if (trimmedName !== current.name) patch.name = trimmedName;
    if (floorsNum !== current.floors) patch.floors = floorsNum;
    const trimmedArea = blockEditForm.area.trim();
    if (trimmedArea !== (current.area ?? "")) patch.area = trimmedArea;
    const curColleges = [...(current.collegeIds ?? [])].sort().join(",");
    const nextColleges = [...blockEditForm.collegeIds].sort().join(",");
    if (curColleges !== nextColleges) patch.collegeIds = blockEditForm.collegeIds;

    if (Object.keys(patch).length === 0) {
      setBlockEditOpen(false);
      return;
    }

    setSavingBlock(true);
    try {
      await api(`/api/hostel/blocks/${current.id}`, "PATCH", patch);
      toast({ title: `Updated ${trimmedName}.` });
      setBlockEditOpen(false);
      onChange();
    } catch (e) {
      fail(e);
    } finally {
      setSavingBlock(false);
    }
  };

  const closeEditRooms = () => {
    setBulkEdit(false);
    setEditAction("MODIFY");
    setSelectedIds([]);
  };

  const handleAddRooms = async () => {
    if (!current) return;
    if (targetFloors.length === 0) {
      toast({ title: "No floors match that selection.", variant: "destructive" });
      return;
    }
    if (!Number.isInteger(countNum) || countNum < 1 || countNum > 100) {
      toast({ title: "Enter number of rooms between 1 and 100.", variant: "destructive" });
      return;
    }
    if (!Number.isInteger(defaultBedsNum) || defaultBedsNum < 1 || defaultBedsNum > MAX_BEDS_PER_ROOM) {
      toast({ title: `Enter beds per room between 1 and ${MAX_BEDS_PER_ROOM}.`, variant: "destructive" });
      return;
    }
    setAddingRooms(true);
    try {
      await postRoomsInBatches(current.id, roomsToAdd);
      toast({
        title: `${roomsToAdd.length} room${roomsToAdd.length === 1 ? "" : "s"} added across ${targetFloors.length} floor${targetFloors.length === 1 ? "" : "s"}.`,
      });
      closeEditRooms();
      done();
    } catch (e) {
      fail(e);
    } finally {
      setAddingRooms(false);
    }
  };

  const handleBulkCooling = async (ac: boolean) => {
    if (selectedList.length === 0) {
      toast({ title: "Select at least one room first.", variant: "destructive" });
      return;
    }
    setBulkBusy(true);
    try {
      await api("/api/hostel/rooms", "PATCH", { roomIds: selectedList, ac });
      toast({ title: `${selectedList.length} room${selectedList.length === 1 ? "" : "s"} marked ${ac ? "AC" : "Non-AC"}.` });
      closeEditRooms();
      done();
    } catch (e) {
      fail(e);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkBeds = async () => {
    if (selectedList.length === 0) {
      toast({ title: "Select at least one room first.", variant: "destructive" });
      return;
    }
    const bedsNum = Math.trunc(Number(bulkBeds));
    if (!Number.isInteger(bedsNum) || bedsNum < 1 || bedsNum > MAX_BEDS_PER_ROOM) {
      toast({ title: `Enter beds between 1 and ${MAX_BEDS_PER_ROOM}.`, variant: "destructive" });
      return;
    }
    setBulkBusy(true);
    try {
      await api("/api/hostel/rooms", "PATCH", { roomIds: selectedList, beds: bedsNum });
      toast({ title: `Assigned ${bedsNum} bed${bedsNum === 1 ? "" : "s"} to ${selectedList.length} room${selectedList.length === 1 ? "" : "s"}.` });
      closeEditRooms();
      done();
    } catch (e) {
      fail(e);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkRemove = async () => {
    if (selectedList.length === 0) return;
    setBulkBusy(true);
    try {
      await api("/api/hostel/rooms", "DELETE", { roomIds: selectedList });
      toast({ title: `${selectedList.length} room${selectedList.length === 1 ? "" : "s"} removed.` });
      setConfirmRemoveOpen(false);
      closeEditRooms();
      done();
    } catch (e) {
      fail(e);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {(canBuild || hasRooms) && (
        <div className="flex flex-wrap items-center gap-2">
          {canBuild && (
            <Button
              type="button"
              variant={showAddBlock ? "default" : "outline"}
              onClick={() => {
                onShowAllotChange(false);
                setShowAddBlock((v) => !v);
              }}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Add Block
            </Button>
          )}
          <Button
            type="button"
            variant={showAllot ? "default" : "outline"}
            disabled={!hasRooms}
            title={!hasRooms ? "Create a block and rooms first before allotting students" : undefined}
            onClick={() => {
              setShowAddBlock(false);
              onShowAllotChange(!showAllot);
            }}
          >
            <Users className="h-4 w-4 mr-1.5" />
            Allot Students
          </Button>
          {canBuild && !hasRooms && (
            <span className="text-xs text-muted-foreground">
              Create a block and rooms first before allotting students.
            </span>
          )}
        </div>
      )}
      {canBuild && (
        <>
          {showAddBlock && (
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">Add a Block</p>
                  <p className="text-xs text-muted-foreground">Set the number of floors and rooms per floor to create the whole block at once (enter 0 rooms to add an empty block).</p>
                </div>
                <Button type="button" size="sm" variant="ghost" onClick={() => setShowAddBlock(false)}>
                  Cancel
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 items-end">
                <div className="space-y-1.5">
                  <Label htmlFor="block-name" className="text-xs text-muted-foreground">Block Name</Label>
                  <Input id="block-name" placeholder="e.g. Block A" value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="block-code" className="text-xs text-muted-foreground">Block Code</Label>
                  <Input id="block-code" placeholder="e.g. A" value={nb.code} onChange={(e) => setNb({ ...nb, code: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="block-gender" className="text-xs text-muted-foreground">Hostel For</Label>
                  <Select value={nb.gender} onValueChange={(v) => setNb({ ...nb, gender: v })}>
                    <SelectTrigger id="block-gender" className="bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="BOYS">Boys</SelectItem>
                      <SelectItem value="GIRLS">Girls</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="block-area" className="text-xs text-muted-foreground">Area / Campus Zone</Label>
                  <Input id="block-area" placeholder="e.g. North Campus" value={nb.area} onChange={(e) => setNb({ ...nb, area: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="block-floors" className="text-xs text-muted-foreground">No. of Floors</Label>
                  <Input id="block-floors" type="number" min={1} max={MAX_FLOORS} placeholder="e.g. 4" value={nb.floors} onChange={(e) => setNb({ ...nb, floors: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="block-rooms-per-floor" className="text-xs text-muted-foreground">Rooms / Floor</Label>
                  <Input id="block-rooms-per-floor" type="number" min={0} max={100} placeholder="e.g. 10" value={nb.roomsPerFloor} onChange={(e) => setNb({ ...nb, roomsPerFloor: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="block-beds-per-room" className="text-xs text-muted-foreground">Default Beds</Label>
                  <Input id="block-beds-per-room" type="number" min={1} max={MAX_BEDS_PER_ROOM} placeholder="e.g. 4" value={nb.beds} onChange={(e) => setNb({ ...nb, beds: e.target.value })} />
                </div>
                {colleges.length > 0 && (
                  <CollegeChecklistPicker
                    id="add-block-assigned-colleges"
                    colleges={colleges}
                    value={nb.collegeIds}
                    onChange={(collegeIds) => setNb((prev) => ({ ...prev, collegeIds }))}
                  />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {(() => {
                  const knownAreas = Array.from(new Set(blocks.map((b) => b.area?.trim()).filter((a): a is string => Boolean(a)))).sort();
                  if (!knownAreas.length) return <span />;
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-muted-foreground">Existing areas:</span>
                      {knownAreas.map((a) => (
                        <button key={a} type="button" onClick={() => setNb({ ...nb, area: a })} className="rounded-md border px-2 py-0.5 hover:bg-accent">
                          {a}
                        </button>
                      ))}
                    </div>
                  );
                })()}
                <Button disabled={addingBlock} onClick={handleAddBlock}>
                  {addingBlock ? "Adding..." : "Add Block"}
                </Button>
              </div>
            </div>
          )}
          <RoomExcelImport
            blockId={current?.id}
            blockName={current?.name}
            open={importOpen}
            onOpenChange={onImportOpenChange}
            onImported={done}
          />
        </>
      )}
      {showAllot && hasRooms ? (
        <AllotTab
          mode={mode}
          blocks={blocks}
          colleges={colleges}
          onChange={done}
          importOpen={allotImportOpen}
          onImportOpenChange={onAllotImportOpenChange}
        />
      ) : (
        <>
          {current && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="selected-block" className="text-xs text-muted-foreground">Selected Block</Label>
                <Select value={current.id} onValueChange={(v) => { setBlockId(v); setFloorFilter("0"); setSelectedIds([]); setBulkEdit(false); setEditAction("MODIFY"); setBlockEditOpen(false); }}>
                  <SelectTrigger id="selected-block" className="w-52 bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {sortedFloors.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="filter-floor" className="text-xs text-muted-foreground">Floor</Label>
                  <Select
                    value={activeFloorFilter}
                    onValueChange={(v) => {
                      setFloorFilter(v);
                      setSelectedIds([]);
                    }}
                  >
                    <SelectTrigger id="filter-floor" className="w-48 bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {sortedFloors.map((f) => (
                        <SelectItem key={f} value={String(f)}>
                          {f === 0 ? "Ground Floor" : `Floor ${f}`} ({byFloor.get(f)?.length ?? 0})
                        </SelectItem>
                      ))}
                      {sortedFloors.length > 1 && (
                        <SelectItem value="ALL">All Floors ({allRooms.length})</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pb-1.5 text-sm text-muted-foreground">
                <span>{current.floors} floor{current.floors === 1 ? "" : "s"} · {current.occupied} of {current.beds} beds filled</span>
                {current.area && <Badge variant="secondary">Area: {current.area}</Badge>}
                {(current.collegeIds ?? []).length > 0 && (
                  <Badge variant="outline">
                    Colleges: {(current.collegeIds ?? []).map((id) => collegeName(id)).join(", ")}
                  </Badge>
                )}
                {canBuild && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 px-2.5 text-xs"
                    onClick={openBlockEdit}
                  >
                    <Pencil className="h-3.5 w-3.5 mr-1.5" />
                    Edit Block
                  </Button>
                )}
              </div>
            </div>
            {HOSTEL_ATTENDANCE_ENABLED && (
              <div className="flex items-center gap-2 pb-1">
                <Badge variant={current.geofence ? "outline" : "secondary"}>
                  {current.geofence ? `Location set (${current.geofence.shape})` : "No location boundary"}
                </Badge>
                {canBuild && (
                  <Button size="sm" variant="outline" onClick={() => setGeoOpen(true)}>
                    Location Boundary
                  </Button>
                )}
              </div>
            )}
          </div>
          {blockEditOpen && canBuild && (
            <Dialog open onOpenChange={(o) => !o && !savingBlock && setBlockEditOpen(false)}>
              <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Edit Hostel Block</DialogTitle>
                </DialogHeader>
                <div className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="edit-block-name" className="text-xs">Block Name *</Label>
                    <Input
                      id="edit-block-name"
                      value={blockEditForm.name}
                      onChange={(e) => setBlockEditForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="e.g. Block A"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-block-floors" className="text-xs">No. of Floors *</Label>
                      <Input
                        id="edit-block-floors"
                        type="number"
                        min={1}
                        max={MAX_FLOORS}
                        value={blockEditForm.floors}
                        onChange={(e) => setBlockEditForm((prev) => ({ ...prev, floors: e.target.value }))}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="edit-block-area" className="text-xs">Area / Campus Zone</Label>
                      <Input
                        id="edit-block-area"
                        value={blockEditForm.area}
                        onChange={(e) => setBlockEditForm((prev) => ({ ...prev, area: e.target.value }))}
                        placeholder="e.g. North Campus"
                      />
                    </div>
                  </div>
                  {(() => {
                    const knownAreas = Array.from(
                      new Set(blocks.map((b) => b.area?.trim()).filter((a): a is string => Boolean(a))),
                    );
                    if (knownAreas.length === 0) return null;
                    return (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-muted-foreground">Quick area:</span>
                        {knownAreas.map((a) => (
                          <button
                            key={a}
                            type="button"
                            onClick={() => setBlockEditForm((prev) => ({ ...prev, area: a }))}
                            className="rounded-md border px-2 py-0.5 text-xs hover:bg-accent"
                          >
                            {a}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                  {colleges.length > 0 && (
                    <CollegeChecklistPicker
                      id="edit-block-assigned-colleges"
                      insideDialog
                      colleges={colleges}
                      value={blockEditForm.collegeIds}
                      onChange={(collegeIds) => setBlockEditForm((prev) => ({ ...prev, collegeIds }))}
                    />
                  )}
                  <div className="flex justify-end gap-2 pt-1">
                    <Button variant="outline" disabled={savingBlock} onClick={() => setBlockEditOpen(false)}>Cancel</Button>
                    <Button disabled={savingBlock} onClick={handleSaveBlockEdit}>
                      {savingBlock ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          )}
          {HOSTEL_ATTENDANCE_ENABLED && geoOpen && canBuild && (
            <BlockGeofenceDialog block={current} onClose={() => setGeoOpen(false)} onSaved={() => { setGeoOpen(false); onChange(); }} />
          )}
          {canBuild && allRooms.length === 0 && !rooms.isLoading && !rooms.isError && current.rooms === 0 && (
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">Add Rooms to Floors</p>
                  <p className="text-xs text-muted-foreground">Add rooms across all floors or a single floor. Once added, use Edit Rooms to add/remove rooms or set AC / Non-AC and beds.</p>
                </div>
                <span className="text-xs text-muted-foreground">
                  {roomsToAdd.length > 0
                    ? `Will add ${roomsToAdd.length} room${roomsToAdd.length === 1 ? "" : "s"} across ${targetFloors.length} floor${targetFloors.length === 1 ? "" : "s"}`
                    : ""}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 items-end">
                <div className="space-y-1.5">
                  <Label htmlFor="fill-target" className="text-xs text-muted-foreground">Apply To</Label>
                  <Select value={effectiveTarget} onValueChange={(v) => setFill({ ...fill, target: v })}>
                    <SelectTrigger id="fill-target" className="bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All Floors ({current.floors})</SelectItem>
                      {Array.from({ length: current.floors }, (_, i) => (
                        <SelectItem key={i} value={String(i)}>{i === 0 ? "Ground Floor" : `Floor ${i}`}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fill-count" className="text-xs text-muted-foreground">Rooms per Floor</Label>
                  <Input id="fill-count" type="number" min={1} max={100} placeholder="e.g. 10" value={fill.count} onChange={(e) => setFill({ ...fill, count: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fill-beds" className="text-xs text-muted-foreground">Default Beds / Room</Label>
                  <Input id="fill-beds" type="number" min={1} max={MAX_BEDS_PER_ROOM} placeholder="e.g. 4" value={fill.beds} onChange={(e) => setFill({ ...fill, beds: e.target.value })} />
                </div>
                <Button disabled={addingRooms || roomsToAdd.length === 0} onClick={handleAddRooms}>
                  {addingRooms ? "Adding..." : "Add Rooms"}
                </Button>
              </div>
            </div>
          )}
          {canBuild && allRooms.length > 0 && !bulkEdit && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-sm font-medium text-muted-foreground">
                {activeFloorFilter === "ALL"
                  ? `All Rooms (${visibleRooms.length})`
                  : `${activeFloorFilter === "0" ? "Ground Floor" : `Floor ${activeFloorFilter}`} (${visibleRooms.length} rooms)`}
              </p>
              <Button type="button" size="sm" variant="outline" onClick={() => { setEditAction("MODIFY"); setBulkEdit(true); }}>
                <Pencil className="h-3.5 w-3.5 mr-1.5" />
                Edit Rooms
              </Button>
            </div>
          )}
          {canBuild && allRooms.length > 0 && bulkEdit && (
            <div className="rounded-xl border bg-card p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={editAction === "MODIFY" ? "default" : "outline"}
                    onClick={() => setEditAction("MODIFY")}
                  >
                    Modify Selected
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={editAction === "ADD" ? "default" : "outline"}
                    onClick={() => setEditAction("ADD")}
                  >
                    <Plus className="h-3.5 w-3.5 mr-1.5" />
                    Add More Rooms
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  {editAction === "MODIFY" && (
                    <span className="text-xs font-medium text-muted-foreground">
                      {selectedList.length} of {visibleRooms.length} selected
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label="Close edit rooms"
                    title="Close"
                    onClick={closeEditRooms}
                    className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {editAction === "MODIFY" ? (
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Select one or more rooms below (or use Select All / floor checkboxes), then set AC / Non-AC, assign beds, or remove them.
                  </p>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-accent">
                        <Checkbox
                          checked={visibleRooms.length > 0 && selectedSet.size === visibleRooms.length}
                          onCheckedChange={toggleSelectAll}
                        />
                        <span>Select All ({visibleRooms.length})</span>
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!hasNonAcRooms}
                        onClick={() => setSelectedIds(visibleRooms.filter((r) => !r.ac).map((r) => r.id))}
                      >
                        Select Non-AC
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!hasAcRooms}
                        onClick={() => setSelectedIds(visibleRooms.filter((r) => r.ac).map((r) => r.id))}
                      >
                        Select AC
                      </Button>
                      {selectedList.length > 0 && (
                        <Button type="button" variant="ghost" onClick={() => setSelectedIds([])}>
                          Clear
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!canSetAc || bulkBusy}
                        onClick={() => handleBulkCooling(true)}
                      >
                        Set AC
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!canSetNonAc || bulkBusy}
                        onClick={() => handleBulkCooling(false)}
                      >
                        Set Non-AC
                      </Button>
                      <div className="flex items-end gap-2 pl-2 border-l">
                        <div className="space-y-1">
                          <Label htmlFor="bulk-beds" className="text-xs text-muted-foreground">Beds</Label>
                          <Input
                            id="bulk-beds"
                            type="number"
                            min={1}
                            max={MAX_BEDS_PER_ROOM}
                            value={bulkBeds}
                            onChange={(e) => setBulkBeds(e.target.value)}
                            className="w-20"
                          />
                        </div>
                        <Button
                          type="button"
                          disabled={selectedList.length === 0 || bulkBusy}
                          onClick={handleBulkBeds}
                        >
                          Assign Beds
                        </Button>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={selectedList.length === 0 || bulkBusy}
                        onClick={() => setConfirmRemoveOpen(true)}
                        className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4 mr-1.5" />
                        Remove
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">Add rooms across all floors, empty floors, or a single floor.</p>
                    <span className="text-xs text-muted-foreground">
                      {roomsToAdd.length > 0
                        ? `Will add ${roomsToAdd.length} room${roomsToAdd.length === 1 ? "" : "s"} across ${targetFloors.length} floor${targetFloors.length === 1 ? "" : "s"}`
                        : effectiveTarget === "EMPTY" && emptyFloors.length === 0
                          ? "All floors already have rooms"
                          : ""}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 items-end">
                    <div className="space-y-1.5">
                      <Label htmlFor="fill-target" className="text-xs text-muted-foreground">Apply To</Label>
                      <Select value={effectiveTarget} onValueChange={(v) => setFill({ ...fill, target: v })}>
                        <SelectTrigger id="fill-target" className="bg-background">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ALL">All Floors ({current.floors})</SelectItem>
                          {emptyFloors.length > 0 && emptyFloors.length < current.floors && (
                            <SelectItem value="EMPTY">Empty Floors Only ({emptyFloors.length})</SelectItem>
                          )}
                          {Array.from({ length: current.floors }, (_, i) => (
                            <SelectItem key={i} value={String(i)}>{i === 0 ? "Ground Floor" : `Floor ${i}`}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="fill-count" className="text-xs text-muted-foreground">Rooms per Floor</Label>
                      <Input id="fill-count" type="number" min={1} max={100} placeholder="e.g. 10" value={fill.count} onChange={(e) => setFill({ ...fill, count: e.target.value })} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="fill-beds" className="text-xs text-muted-foreground">Default Beds / Room</Label>
                      <Input id="fill-beds" type="number" min={1} max={MAX_BEDS_PER_ROOM} placeholder="e.g. 4" value={fill.beds} onChange={(e) => setFill({ ...fill, beds: e.target.value })} />
                    </div>
                    <Button type="button" disabled={addingRooms || roomsToAdd.length === 0} onClick={handleAddRooms}>
                      <Plus className="h-4 w-4 mr-1.5" />
                      {addingRooms ? "Adding..." : "Add Rooms"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
          <Dialog open={confirmRemoveOpen} onOpenChange={setConfirmRemoveOpen}>
            <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Remove {selectedList.length} Room{selectedList.length === 1 ? "" : "s"}?</DialogTitle>
                <DialogDescription>
                  Selected unoccupied rooms will be permanently removed from {current.name}. Rooms with students living in them cannot be removed.
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" disabled={bulkBusy} onClick={() => setConfirmRemoveOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" variant="destructive" disabled={bulkBusy} onClick={handleBulkRemove}>
                  {bulkBusy ? "Removing..." : `Remove ${selectedList.length} Room${selectedList.length === 1 ? "" : "s"}`}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          {visibleFloors.map((f) => {
            const floorRooms = byFloor.get(f)!.sort((a, b) => a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));
            const floorAcCount = floorRooms.filter((r) => r.ac).length;
            const selectingRooms = canBuild && bulkEdit && editAction === "MODIFY";
            const allFloorSelected = floorRooms.length > 0 && floorRooms.every((r) => selectedSet.has(r.id));
            return (
              <div key={f} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {selectingRooms && (
                      <Checkbox
                        aria-label={`Select all rooms on ${f === 0 ? "Ground Floor" : `Floor ${f}`}`}
                        checked={allFloorSelected}
                        onCheckedChange={() => toggleFloorSelect(floorRooms)}
                      />
                    )}
                    <p className="font-semibold">{f === 0 ? "Ground Floor" : `Floor ${f}`}</p>
                    <span className="text-xs text-muted-foreground">
                      {floorRooms.length} room{floorRooms.length === 1 ? "" : "s"} · {floorAcCount} AC · {floorRooms.length - floorAcCount} Non-AC
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-6">
                  {floorRooms.map((r) => {
                    const isSelected = selectingRooms && selectedSet.has(r.id);
                    return (
                      <div
                        key={r.id}
                        onClick={selectingRooms ? () => toggleSelect(r.id) : () => setActiveRoom(r)}
                        className={`rounded-lg border p-2.5 text-sm transition-colors cursor-pointer ${
                          selectingRooms ? "hover:bg-accent/40" : "hover:border-primary/60 hover:bg-accent/30"
                        } ${
                          isSelected ? "border-primary bg-primary/5 ring-1 ring-primary" : ""
                        } ${r.active ? "" : "opacity-50"}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="flex items-center gap-1.5 font-medium">
                            {selectingRooms && (
                              <Checkbox
                                aria-label={`Select room ${r.roomNo}`}
                                checked={isSelected}
                                onClick={(e) => e.stopPropagation()}
                                onCheckedChange={() => toggleSelect(r.id)}
                              />
                            )}
                            <span>{r.roomNo}</span>
                          </span>
                          <Badge
                            variant="outline"
                            className={r.ac ? "border-sky-200 bg-sky-50 text-sky-700" : ""}
                          >
                            {r.ac ? "AC" : "Non-AC"}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {filled(r.id)} of {r.beds} beds{!r.active ? " · Inactive" : ""}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {rooms.isError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              <span>{rooms.error instanceof Error ? rooms.error.message : "Unable to load rooms."}</span>
              <Button size="sm" variant="outline" onClick={() => rooms.refetch()}>Retry</Button>
            </div>
          )}
          {!byFloor.size && !rooms.isLoading && !rooms.isError && (
            <p className="text-sm text-muted-foreground">No rooms yet.</p>
          )}
          {activeRoom && (
            <RoomDetailDialog
              room={activeRoom}
              blockName={current.name}
              canBuild={canBuild}
              mode={mode}
              allotments={(allots.data?.allotments ?? []).filter((a) => a.roomId === activeRoom.id)}
              collegeName={collegeName}
              onClose={() => setActiveRoom(null)}
              onSaved={() => { setActiveRoom(null); done(); }}
            />
          )}
        </>
      )}
          {!current && (
            <p className="text-sm text-muted-foreground">
              {canBuild ? "No blocks yet. Click Add Block above to create one." : "No blocks yet."}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function RoomDetailDialog({
  room,
  blockName,
  canBuild,
  mode,
  allotments,
  collegeName,
  onClose,
  onSaved,
}: {
  room: HostelRoom;
  blockName: string;
  canBuild: boolean;
  mode: HostelMode;
  allotments: HostelAllotment[];
  collegeName: (id: string) => string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [roomNo, setRoomNo] = useState(room.roomNo);
  const [ac, setAc] = useState(room.ac);
  const [beds, setBeds] = useState(String(room.beds));
  const [active, setActive] = useState(room.active);
  const [busy, setBusy] = useState(false);

  const byBed = new Map<number, HostelAllotment>();
  for (const a of allotments) byBed.set(a.bedNo, a);
  const bedCount = Math.max(room.beds, allotments.reduce((m, a) => Math.max(m, a.bedNo), 0));
  const detailHref = (cId: string, sId: string) => `${detailBase(mode)}/${cId}/${sId}`;

  const cleanNo = roomNo.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10);
  const bedsNum = Math.trunc(Number(beds));
  const hasChanges =
    cleanNo !== room.roomNo ||
    ac !== room.ac ||
    bedsNum !== room.beds ||
    active !== room.active;

  const handleSave = async () => {
    if (!cleanNo) {
      toast({ title: "Enter a room number.", variant: "destructive" });
      return;
    }
    if (!Number.isInteger(bedsNum) || bedsNum < 1 || bedsNum > MAX_BEDS_PER_ROOM) {
      toast({ title: `Enter beds between 1 and ${MAX_BEDS_PER_ROOM}.`, variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await api(`/api/hostel/rooms/${room.id}`, "PATCH", {
        roomNo: cleanNo,
        ac,
        beds: bedsNum,
        active,
      });
      toast({ title: `Room ${cleanNo} updated.` });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span>Room {room.roomNo}</span>
            <Badge variant="outline" className={room.ac ? "border-sky-200 bg-sky-50 text-sky-700" : ""}>
              {room.ac ? "AC" : "Non-AC"}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            {blockName} · {room.floor === 0 ? "Ground Floor" : `Floor ${room.floor}`} · {allotments.length} of {room.beds} beds filled
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {canBuild && (
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3">
              <p className="text-sm font-medium">Edit Room Details</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="room-detail-no" className="text-xs text-muted-foreground">Room Number</Label>
                  <Input
                    id="room-detail-no"
                    value={roomNo}
                    maxLength={10}
                    onChange={(e) => setRoomNo(e.target.value.toUpperCase())}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="room-detail-ac" className="text-xs text-muted-foreground">Room Cooling</Label>
                  <Select value={ac ? "AC" : "NON_AC"} onValueChange={(v) => setAc(v === "AC")}>
                    <SelectTrigger id="room-detail-ac" className="bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NON_AC">Non-AC</SelectItem>
                      <SelectItem value="AC">AC</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="room-detail-beds" className="text-xs text-muted-foreground">No. of Beds</Label>
                  <Input
                    id="room-detail-beds"
                    type="number"
                    min={1}
                    max={MAX_BEDS_PER_ROOM}
                    value={beds}
                    onChange={(e) => setBeds(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={active} onCheckedChange={(c) => setActive(c === true)} />
                  <span>Active for allotment</span>
                </label>
                <Button type="button" size="sm" disabled={busy || !hasChanges} onClick={handleSave}>
                  {busy ? "Saving..." : "Save Changes"}
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-sm font-medium">
              Students & Beds ({allotments.length} / {room.beds} occupied)
            </p>
            <div className="divide-y rounded-lg border">
              {Array.from({ length: bedCount }, (_, i) => i + 1).map((bedNo) => {
                const a = byBed.get(bedNo);
                return (
                  <div key={bedNo} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                    {a ? (
                      <>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline">Bed {bedNo}</Badge>
                            <span className="font-medium">{a.name}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {[a.regdNo, collegeName(a.collegeId)].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <Button size="sm" variant="outline" asChild>
                          <Link href={detailHref(a.collegeId, a.studentId)}>Details</Link>
                        </Button>
                      </>
                    ) : (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Badge variant="outline">Bed {bedNo}</Badge>
                        <span className="text-xs">Vacant</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AllotTab({
  mode,
  blocks,
  colleges,
  onChange,
  importOpen,
  onImportOpenChange,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
  onChange: () => void;
  importOpen: boolean;
  onImportOpenChange: (open: boolean) => void;
}) {
  const [collegeId, setCollegeId] = useState("");
  const [genderFilter, setGenderFilter] = useState<"" | "ALL" | "BOYS" | "GIRLS">("");
  const [allotFilter, setAllotFilter] = useState<"" | "WITHOUT_ROOM" | "WITH_ROOM" | "ALL">("");
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<Pick | null>(null);
  const cid = collegeId;
  const selectedCollegeName = colleges.find((c) => c.id === cid)?.name;
  const qTrim = useDebouncedValue(q.trim());
  const hasAllotQuery = Boolean(cid) && (Boolean(genderFilter) || Boolean(allotFilter) || qTrim.length >= 2);
  const effectiveAllotView = allotFilter || (hasAllotQuery ? "ALL" : "");
  const free = useQuery({
    queryKey: ["hostel", "free", cid, genderFilter, qTrim],
    enabled: hasAllotQuery && (effectiveAllotView === "WITHOUT_ROOM" || effectiveAllotView === "ALL"),
    queryFn: () => {
      const genderArg = genderFilter === "BOYS" || genderFilter === "GIRLS" ? `&gender=${genderFilter}` : "";
      return api<{ students: Pick[] }>(`/api/hostel/students?collegeId=${cid}${genderArg}&q=${encodeURIComponent(qTrim)}`);
    },
  });
  const placed = useQuery({
    queryKey: ["hostel", "placed", cid, qTrim],
    enabled: hasAllotQuery && (effectiveAllotView === "WITH_ROOM" || effectiveAllotView === "ALL"),
    queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?collegeId=${cid}&q=${encodeURIComponent(qTrim)}&limit=250`),
  });
  const blockName = (id: string) => blocks.find((b) => b.id === id)?.name ?? "";
  const [moving, setMoving] = useState<HostelAllotment | null>(null);
  const reload = () => { onChange(); free.refetch(); placed.refetch(); };
  const detailHref = (cId: string, sId: string) => `${detailBase(mode)}/${cId}/${sId}`;

  const qTerm = qTrim.toLowerCase();
  const matchesGender = (g: string) => !genderFilter || genderFilter === "ALL" || blockGenderOf(g) === genderFilter;
  const freeStudents = hasAllotQuery ? (free.data?.students ?? []).filter((s) => matchesGender(s.gender)) : [];
  const placedStudents = hasAllotQuery
    ? (placed.data?.allotments ?? [])
        .filter((a) => matchesGender(a.gender))
        .filter((a) => !qTerm || `${a.name} ${a.regdNo} ${blockName(a.blockId)}`.toLowerCase().includes(qTerm))
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        {colleges.length > 0 && (
          <div className="space-y-1.5">
            <Label htmlFor="allot-college" className="text-xs text-muted-foreground">College</Label>
            <Select value={cid} onValueChange={setCollegeId}>
              <SelectTrigger id="allot-college" className="w-full sm:w-64 bg-background">
                <SelectValue placeholder="Select College" />
              </SelectTrigger>
              <SelectContent>
                {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="allot-gender" className="text-xs text-muted-foreground">Gender</Label>
          <Select value={genderFilter} onValueChange={(v) => setGenderFilter(v as "" | "ALL" | "BOYS" | "GIRLS")}>
            <SelectTrigger id="allot-gender" className="w-40 bg-background">
              <SelectValue placeholder="Select Gender" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Students</SelectItem>
              <SelectItem value="BOYS">Boys (Male)</SelectItem>
              <SelectItem value="GIRLS">Girls (Female)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="allot-status" className="text-xs text-muted-foreground">Room Allotment</Label>
          <Select value={allotFilter} onValueChange={(v) => setAllotFilter(v as "" | "WITHOUT_ROOM" | "WITH_ROOM" | "ALL")}>
            <SelectTrigger id="allot-status" className="w-full sm:w-60 bg-background">
              <SelectValue placeholder="Select Room Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="WITHOUT_ROOM">Without Room Allotment</SelectItem>
              <SelectItem value="WITH_ROOM">With Allotted Room</SelectItem>
              <SelectItem value="ALL">All Students</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
          <Label htmlFor="allot-search" className="text-xs text-muted-foreground">Search Student</Label>
          <Input id="allot-search" placeholder="Search by name or Regd. No" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <AllotmentExcelImport
        collegeId={cid || colleges[0]?.id || ""}
        collegeName={selectedCollegeName ?? colleges[0]?.name}
        open={importOpen}
        onOpenChange={onImportOpenChange}
        onImported={reload}
      />
      {!hasAllotQuery && (
        <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
          Select a College and Gender or Room Allotment filter (or search by name / Regd. No) to load students.
        </div>
      )}
      {hasAllotQuery && (effectiveAllotView === "WITHOUT_ROOM" || effectiveAllotView === "ALL") && (
        <div className="rounded-xl border bg-card p-4">
          <p className="mb-2 font-semibold">Hostel Students Without a Room ({freeStudents.length})</p>
          <div className="divide-y">
            {freeStudents.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <Link href={detailHref(cid, s.id)} className="font-medium text-primary hover:underline">{s.name}</Link>
                  {" "}
                  <span className="text-muted-foreground">· {[s.regdNo, s.gender || "Gender not set", s.department].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" asChild><Link href={detailHref(cid, s.id)}>Details</Link></Button>
                  <Button size="sm" onClick={() => setTarget(s)}>Allot Room</Button>
                </span>
              </div>
            ))}
            {!freeStudents.length && (
              <p className="text-sm text-muted-foreground">
                {free.isLoading ? "Loading..." : !genderFilter || genderFilter === "ALL" ? "Every hostel student of this college has a room." : "No unallotted students match this gender filter."}
              </p>
            )}
          </div>
        </div>
      )}
      {hasAllotQuery && (effectiveAllotView === "WITH_ROOM" || effectiveAllotView === "ALL") && (
        <div className="rounded-xl border bg-card p-4">
          <p className="mb-2 font-semibold">Students With a Room ({placedStudents.length})</p>
          <div className="divide-y">
            {placedStudents.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <Link href={detailHref(a.collegeId, a.studentId)} className="font-medium text-primary hover:underline">{a.name}</Link>
                  {" "}
                  <span className="text-muted-foreground">· {[a.regdNo, blockName(a.blockId), `Bed ${a.bedNo}`].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" asChild><Link href={detailHref(a.collegeId, a.studentId)}>Details</Link></Button>
                  <Button size="sm" variant="outline" onClick={() => setMoving(a)}>Move</Button>
                  <Button size="sm" variant="outline" onClick={async () => { if (!confirm(`Vacate ${a.name}?`)) return; try { await api("/api/hostel/allotments", "POST", { action: "VACATE", collegeId: a.collegeId, studentId: a.studentId }); toast({ title: "Room vacated." }); reload(); } catch (e) { fail(e); } }}>Vacate</Button>
                </span>
              </div>
            ))}
            {!placedStudents.length && (
              <p className="text-sm text-muted-foreground">
                {placed.isLoading ? "Loading..." : qTerm || (genderFilter && genderFilter !== "ALL") ? "No allotted students match the current filters." : "No students allotted yet."}
              </p>
            )}
          </div>
        </div>
      )}
      {target && <BedDialog title={`Allot Room to ${target.name}`} blocks={blocks} collegeId={cid} gender={target.gender} onClose={() => setTarget(null)} onPick={async (roomId, bedNo) => { await api("/api/hostel/allotments", "POST", { action: "ALLOT", collegeId: cid, studentId: target.id, roomId, bedNo }); toast({ title: "Room allotted." }); setTarget(null); reload(); }} />}
      {moving && <BedDialog title={`Move ${moving.name}`} blocks={blocks} collegeId={moving.collegeId} gender={moving.gender} onClose={() => setMoving(null)} onPick={async (roomId, bedNo) => { await api("/api/hostel/allotments", "POST", { action: "MOVE", collegeId: moving.collegeId, studentId: moving.studentId, roomId, bedNo }); toast({ title: "Room changed." }); setMoving(null); reload(); }} />}
    </div>
  );
}

function BedDialog({ title, blocks, collegeId, gender, onClose, onPick }: { title: string; blocks: BlockSummary[]; collegeId: string; gender: string; onClose: () => void; onPick: (roomId: string, bedNo: number) => Promise<void> }) {
  const want = blockGenderOf(gender);
  const usable = want
    ? blocks.filter((b) => b.active && b.gender === want && (!b.collegeIds?.length || b.collegeIds.includes(collegeId)))
    : [];
  const [blockId, setBlockId] = useState(usable[0]?.id ?? "");
  const [floorFilter, setFloorFilter] = useState("");
  const [roomId, setRoomId] = useState("");
  const [bedNo, setBedNo] = useState("");
  const [busy, setBusy] = useState(false);
  const rooms = useQuery({ queryKey: ["hostel", "rooms", blockId], enabled: !!blockId, queryFn: () => api<{ rooms: HostelRoom[] }>(`/api/hostel/rooms?blockId=${blockId}`) });
  const allots = useQuery({ queryKey: ["hostel", "allots", blockId], enabled: !!blockId, queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?blockId=${blockId}`) });
  const list = (rooms.data?.rooms ?? []).filter((r) => r.active).sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));
  const floorOptions = [...new Set(list.map((r) => r.floor))].sort((a, b) => a - b);
  const activeFloor = floorFilter && floorOptions.includes(Number(floorFilter)) ? floorFilter : String(floorOptions[0] ?? "");
  const floorRooms = list.filter((r) => String(r.floor) === activeFloor);
  const blockAllots = allots.data?.allotments ?? [];
  const takenByRoom = new Map<string, Set<number>>();
  for (const a of blockAllots) {
    if (!takenByRoom.has(a.roomId)) takenByRoom.set(a.roomId, new Set());
    takenByRoom.get(a.roomId)!.add(a.bedNo);
  }
  const room = floorRooms.find((r) => r.id === roomId);
  const taken = room ? (takenByRoom.get(room.id) ?? new Set<number>()) : new Set<number>();
  const freeBeds = room ? Array.from({ length: room.beds }, (_, i) => i + 1).filter((n) => !taken.has(n)) : [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {want
              ? `Showing ${want === "BOYS" ? "Boys" : "Girls"} hostel blocks only. Select block, floor, room, and bed.`
              : "Student gender must be Male or Female to allot a hostel room."}
          </DialogDescription>
        </DialogHeader>
        {!want ? (
          <div className="space-y-3">
            <p className="text-sm text-destructive">
              Only Male or Female students can be allotted to Boys / Girls hostel blocks. Update the student&apos;s gender first.
            </p>
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            </div>
          </div>
        ) : usable.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              No active {want === "BOYS" ? "Boys" : "Girls"} hostel blocks available.
            </p>
            <div className="flex justify-end">
              <Button type="button" variant="outline" onClick={onClose}>Close</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bed-dialog-block" className="text-xs text-muted-foreground">
                Hostel Block ({want === "BOYS" ? "Boys" : "Girls"})
              </Label>
              <Select
                value={blockId}
                onValueChange={(v) => {
                  setBlockId(v);
                  setFloorFilter("");
                  setRoomId("");
                  setBedNo("");
                }}
              >
                <SelectTrigger id="bed-dialog-block" className="bg-background">
                  <SelectValue placeholder="Select a block" />
                </SelectTrigger>
                <SelectContent>
                  {usable.map((b) => <SelectItem key={b.id} value={b.id}>{b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {floorOptions.length > 0 ? (
              <div className="space-y-1.5">
                <Label htmlFor="bed-dialog-floor" className="text-xs text-muted-foreground">Floor</Label>
                <Select
                  value={activeFloor}
                  onValueChange={(v) => {
                    setFloorFilter(v);
                    setRoomId("");
                    setBedNo("");
                  }}
                >
                  <SelectTrigger id="bed-dialog-floor" className="bg-background">
                    <SelectValue placeholder="Select a floor" />
                  </SelectTrigger>
                  <SelectContent>
                    {floorOptions.map((f) => (
                      <SelectItem key={f} value={String(f)}>
                        {f === 0 ? "Ground Floor" : `Floor ${f}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : !rooms.isLoading ? (
              <p className="text-sm text-muted-foreground">No active rooms in this block yet.</p>
            ) : null}

            {floorRooms.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor="bed-dialog-room" className="text-xs text-muted-foreground">Room</Label>
                <Select value={roomId} onValueChange={(v) => { setRoomId(v); setBedNo(""); }}>
                  <SelectTrigger id="bed-dialog-room" className="bg-background">
                    <SelectValue placeholder="Select a room" />
                  </SelectTrigger>
                  <SelectContent>
                    {floorRooms.map((r) => {
                      const freeCount = r.beds - (takenByRoom.get(r.id)?.size ?? 0);
                      return (
                        <SelectItem key={r.id} value={r.id} disabled={freeCount <= 0}>
                          {r.roomNo} · {r.ac ? "AC" : "Non-AC"} · {freeCount > 0 ? `${freeCount} of ${r.beds} free` : "Full"}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            {room && (
              <div className="space-y-1.5">
                <Label htmlFor="bed-dialog-bed" className="text-xs text-muted-foreground">Bed</Label>
                <Select value={bedNo} onValueChange={setBedNo}>
                  <SelectTrigger id="bed-dialog-bed" className="bg-background">
                    <SelectValue placeholder="Select a bed" />
                  </SelectTrigger>
                  <SelectContent>
                    {freeBeds.map((n) => <SelectItem key={n} value={String(n)}>Bed {n}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            {room && !freeBeds.length && <p className="text-sm text-muted-foreground">Every bed in this room is taken.</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button
                disabled={!roomId || !bedNo || busy}
                onClick={async () => {
                  setBusy(true);
                  try { await onPick(roomId, Number(bedNo)); } catch (e) { fail(e); } finally { setBusy(false); }
                }}
              >
                {busy ? "Saving..." : "Confirm"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const DEFAULT_WARDEN_PASSWORD = "12345678";

type WardenFormField = "name" | "fatherName" | "mobile" | "aadhaar" | "dateOfJoining" | "email" | "password" | "address" | "spouseGuardianName" | "spouseGuardianPhone";
type WardenFormErrors = Partial<Record<WardenFormField | "blockIds", string>>;

const EMPTY_WARDEN_FORM: Record<WardenFormField, string> = {
  name: "",
  fatherName: "",
  mobile: "",
  aadhaar: "",
  dateOfJoining: "",
  email: "",
  password: DEFAULT_WARDEN_PASSWORD,
  address: "",
  spouseGuardianName: "",
  spouseGuardianPhone: "",
};

function validateWardenForm(f: Partial<typeof EMPTY_WARDEN_FORM>, blockCount?: number): WardenFormErrors {
  const err: WardenFormErrors = {};
  const name = (f.name ?? "").trim();
  const mobile = (f.mobile ?? "").trim();
  const aadhaar = (f.aadhaar ?? "").trim();
  const dateOfJoining = (f.dateOfJoining ?? "").trim();
  const email = (f.email ?? "").trim();
  const password = f.password ?? "";
  const spouseGuardianPhone = (f.spouseGuardianPhone ?? "").trim();
  if (!name) err.name = "Full name is required.";
  else if (name.length < 2) err.name = "Name must be at least 2 characters.";
  if (!/^[6-9]\d{9}$/.test(mobile)) err.mobile = "Enter a valid 10-digit mobile number (starts with 6-9).";
  if (!/^\d{12}$/.test(aadhaar)) err.aadhaar = "Aadhaar must be exactly 12 numeric digits.";
  if (!dateOfJoining) err.dateOfJoining = "Date of Joining is required.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) err.email = "Enter a valid email address.";
  if (password.trim().length > 0 && password.length < 6) {
    err.password = "Password must be at least 6 characters (or leave blank for default 12345678).";
  }
  if (blockCount !== undefined && blockCount === 0) err.blockIds = "Select at least one hostel block.";
  if (spouseGuardianPhone && !/^[6-9]\d{9}$/.test(spouseGuardianPhone)) {
    err.spouseGuardianPhone = "Spouse/guardian phone must be a valid 10-digit number.";
  }
  return err;
}

function HostelBlockDropdownChecklist({
  blocks,
  selectedIds,
  onChange,
  placeholder = "Select hostel blocks...",
  hasError = false,
  insideDialog = false,
}: {
  blocks: BlockSummary[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  placeholder?: string;
  hasError?: boolean;
  insideDialog?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [genderFilter, setGenderFilter] = useState<"ALL" | "BOYS" | "GIRLS">("ALL");
  const visibleBlocks = blocks.filter((b) => genderFilter === "ALL" || b.gender === genderFilter);
  const selectedSet = new Set(selectedIds);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));

  const toggleBlock = (id: string, checked: boolean) => {
    onChange(checked ? (selectedIds.includes(id) ? selectedIds : [...selectedIds, id]) : selectedIds.filter((x) => x !== id));
  };

  const summaryLabel = (() => {
    if (selectedIds.length === 0) return placeholder;
    if (selectedIds.length === 1) {
      const b = blockMap.get(selectedIds[0]);
      return b ? `${b.name} (${b.gender === "BOYS" ? "Boys" : "Girls"})` : "1 hostel block selected";
    }
    return `${selectedIds.length} hostel blocks selected`;
  })();

  return (
    <div className="space-y-2.5">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-expanded={open}
            className={`flex h-11 w-full items-center justify-between rounded-md border bg-background px-3 py-2 text-sm ring-offset-background hover:bg-muted/30 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 ${hasError ? "border-destructive focus:ring-destructive" : "border-input"}`}
          >
            <span className={selectedIds.length === 0 ? "text-muted-foreground truncate" : "text-foreground truncate"}>
              {summaryLabel}
            </span>
            <ChevronDown className={`h-4 w-4 opacity-50 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" portal={!insideDialog} className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-b pb-2">
            <div className="flex flex-wrap items-center gap-1">
              {(["ALL", "BOYS", "GIRLS"] as const).map((g) => (
                <Button
                  key={g}
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  variant={genderFilter === g ? "default" : "outline"}
                  onClick={() => setGenderFilter(g)}
                >
                  {g === "ALL" ? "All" : g === "BOYS" ? "Boys" : "Girls"}
                </Button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {visibleBlocks.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => onChange(Array.from(new Set([...selectedIds, ...visibleBlocks.map((b) => b.id)])))}
                >
                  Select All
                </Button>
              )}
              {selectedIds.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground"
                  onClick={() => onChange([])}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>

          {visibleBlocks.length > 0 ? (
            <div className="max-h-44 overflow-y-auto divide-y divide-border/50">
              {visibleBlocks.map((b) => {
                const checked = selectedSet.has(b.id);
                return (
                  <label
                    key={b.id}
                    className="flex items-center justify-between gap-2 px-2 py-2 text-sm cursor-pointer rounded hover:bg-muted/50"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Checkbox checked={checked} onCheckedChange={(c) => toggleBlock(b.id, c === true)} />
                      <div className="min-w-0">
                        <p className="font-medium truncate">{b.name}</p>
                        {b.code && <p className="text-[11px] text-muted-foreground">{b.code}</p>}
                      </div>
                    </div>
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {b.gender === "BOYS" ? "Boys" : "Girls"}
                    </Badge>
                  </label>
                );
              })}
            </div>
          ) : (
            <p className="px-2 py-3 text-xs text-muted-foreground text-center">No hostel blocks match the filter.</p>
          )}
        </PopoverContent>
      </Popover>

      {selectedIds.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedIds.map((id) => {
            const b = blockMap.get(id);
            return (
              <Badge key={id} variant="secondary" className="gap-1 pr-1 font-normal">
                <span>{b ? `${b.name} (${b.gender === "BOYS" ? "Boys" : "Girls"})` : id}</span>
                <button
                  type="button"
                  onClick={() => toggleBlock(id, false)}
                  className="rounded-full p-0.5 hover:bg-background/60"
                  aria-label={`Remove ${b?.name ?? id}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function WardenRegistrationForm({
  blocks,
  onCancel,
  onSuccess,
}: {
  blocks: BlockSummary[];
  onCancel: () => void;
  onSuccess: () => void;
}) {
  const [f, setF] = useState(EMPTY_WARDEN_FORM);
  const [photoUrl, setPhotoUrl] = useState("");
  const [selectedBlocks, setSelectedBlocks] = useState<string[]>([]);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<WardenFormErrors>({});
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateField = (key: WardenFormField, value: string) => {
    const next = { ...f, [key]: value };
    setF(next);
    if (errors[key]) {
      const nextErr = validateWardenForm(next);
      setErrors((p) => ({ ...p, [key]: nextErr[key] }));
    }
  };

  const uploadPhotoFile = async (file: File) => {
    setIsUploadingPhoto(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/staff-photo", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Photo upload failed");
      setPhotoUrl(data.url);
      toast({ title: "Photo saved." });
    } catch (err: unknown) {
      fail(err);
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadPhotoFile(file);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({
      name: true, mobile: true, aadhaar: true, dateOfJoining: true, email: true, password: true,
      blockIds: true, spouseGuardianPhone: true,
    });
    const nextErrors = validateWardenForm(f, selectedBlocks.length);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast({ title: "Fix the highlighted fields before submitting.", variant: "destructive" });
      return;
    }
    const effectivePassword = (f.password ?? "").trim() ? f.password : DEFAULT_WARDEN_PASSWORD;
    setSubmitting(true);
    try {
      await api("/api/hostel/wardens", "POST", {
        name: (f.name ?? "").trim(),
        fatherName: (f.fatherName ?? "").trim() || undefined,
        mobile: (f.mobile ?? "").trim(),
        aadhaar: (f.aadhaar ?? "").trim(),
        dateOfJoining: (f.dateOfJoining ?? "").trim(),
        email: (f.email ?? "").trim(),
        password: effectivePassword,
        photoUrl: photoUrl || undefined,
        address: (f.address ?? "").trim() || undefined,
        spouseGuardianName: (f.spouseGuardianName ?? "").trim() || undefined,
        spouseGuardianPhone: (f.spouseGuardianPhone ?? "").trim() || undefined,
        blockIds: selectedBlocks,
      });
      toast({ title: "Warden account created and appointed." });
      setF(EMPTY_WARDEN_FORM);
      setPhotoUrl("");
      setSelectedBlocks([]);
      setTouched({});
      setErrors({});
      onSuccess();
    } catch (err) {
      fail(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} autoComplete="off" noValidate className="rounded-xl border bg-card p-5 space-y-5">
      <CameraCaptureModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={uploadPhotoFile}
        title="Capture Warden Photo"
        description="Position the warden's face in the frame and click capture."
      />

      <div className="space-y-1 border-b pb-3">
        <p className="text-base font-semibold">Warden Registration Form</p>
        <p className="text-xs text-muted-foreground">
          Fields marked with an asterisk (<span className="text-destructive">*</span>) are mandatory.
        </p>
      </div>

      {/* Photo Upload & Camera Capture */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 bg-muted/20 rounded-xl border">
        <div className="relative h-20 w-20 rounded-full bg-muted border-2 border-dashed border-border flex items-center justify-center overflow-hidden shrink-0 mx-auto sm:mx-0">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoUrl} alt="Warden preview" className="h-full w-full object-cover" />
          ) : (
            <Camera className="h-8 w-8 text-muted-foreground opacity-40" />
          )}
        </div>
        <div className="space-y-1.5 flex-1 text-center sm:text-left">
          <Label className="text-xs font-semibold text-foreground">Warden Profile Photo</Label>
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <input type="file" ref={fileInputRef} onChange={handlePhotoSelect} accept="image/png,image/jpeg,image/webp" className="hidden" />
            <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} disabled={isUploadingPhoto} className="gap-1.5">
              <UploadCloud className="h-3.5 w-3.5" />
              <span>{isUploadingPhoto ? "Uploading..." : photoUrl ? "Change File" : "Upload Photo"}</span>
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setIsCameraOpen(true)} disabled={isUploadingPhoto} className="gap-1.5 font-medium">
              <Camera className="h-3.5 w-3.5 text-primary" />
              <span>Take Photo</span>
            </Button>
            {photoUrl && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setPhotoUrl("")} className="text-destructive hover:bg-destructive/10 gap-1">
                <X className="h-3.5 w-3.5" />
                <span>Remove</span>
              </Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">Optional. Take a photo using camera or upload a file (PNG, JPG, WEBP up to 5 MB).</p>
        </div>
      </div>

      {/* 1. Identification & Login Details */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 pb-1 border-b">
          <span className="text-xs font-bold text-foreground uppercase tracking-wider">1. Identification &amp; Login Details</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <Label htmlFor="warden-name" className="text-xs font-medium text-foreground">
              Full Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="warden-name"
              placeholder="Ramesh Kumar"
              value={f.name}
              onBlur={() => { setTouched((p) => ({ ...p, name: true })); setErrors((p) => ({ ...p, name: validateWardenForm(f).name })); }}
              onChange={(e) => updateField("name", e.target.value)}
              className={errors.name && touched.name ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.name && touched.name && <p className="text-[11px] text-destructive font-medium">{errors.name}</p>}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="warden-father" className="text-xs font-medium text-foreground">Father&rsquo;s Name</Label>
              <span className="text-[10px] text-muted-foreground">Optional</span>
            </div>
            <Input
              id="warden-father"
              placeholder="Suresh Kumar"
              value={f.fatherName}
              onChange={(e) => updateField("fatherName", e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warden-mobile" className="text-xs font-medium text-foreground">
              Contact Phone Number <span className="text-destructive">*</span>
            </Label>
            <Input
              id="warden-mobile"
              type="tel"
              placeholder="10-digit mobile (for example 9876543210)"
              value={f.mobile}
              onBlur={() => { setTouched((p) => ({ ...p, mobile: true })); setErrors((p) => ({ ...p, mobile: validateWardenForm(f).mobile })); }}
              onChange={(e) => updateField("mobile", e.target.value.replace(/\D/g, "").slice(0, 10))}
              className={errors.mobile && touched.mobile ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.mobile && touched.mobile && <p className="text-[11px] text-destructive font-medium">{errors.mobile}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warden-aadhaar" className="text-xs font-medium text-foreground">
              Aadhaar Number <span className="text-destructive">*</span>
            </Label>
            <Input
              id="warden-aadhaar"
              inputMode="numeric"
              placeholder="12-digit Aadhaar number"
              value={f.aadhaar}
              onBlur={() => { setTouched((p) => ({ ...p, aadhaar: true })); setErrors((p) => ({ ...p, aadhaar: validateWardenForm(f).aadhaar })); }}
              onChange={(e) => updateField("aadhaar", e.target.value.replace(/\D/g, "").slice(0, 12))}
              className={`font-mono tracking-wider ${errors.aadhaar && touched.aadhaar ? "border-destructive focus-visible:ring-destructive" : ""}`}
            />
            {errors.aadhaar && touched.aadhaar && <p className="text-[11px] text-destructive font-medium">{errors.aadhaar}</p>}
          </div>

          <div className="space-y-1.5 sm:col-span-2 sm:max-w-[calc(50%-0.4375rem)]">
            <Label htmlFor="warden-doj" className="text-xs font-medium text-foreground">
              Date of Joining <span className="text-destructive">*</span>
            </Label>
            <Input
              id="warden-doj"
              type="date"
              value={f.dateOfJoining ?? ""}
              onBlur={() => { setTouched((p) => ({ ...p, dateOfJoining: true })); setErrors((p) => ({ ...p, dateOfJoining: validateWardenForm(f).dateOfJoining })); }}
              onChange={(e) => updateField("dateOfJoining", e.target.value)}
              className={errors.dateOfJoining && touched.dateOfJoining ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.dateOfJoining && touched.dateOfJoining && <p className="text-[11px] text-destructive font-medium">{errors.dateOfJoining}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warden-account-email" className="text-xs font-medium text-foreground">
              Email Address <span className="text-destructive">*</span>
            </Label>
            <Input
              id="warden-account-email"
              name="warden_account_email"
              type="text"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="warden@college.edu"
              value={f.email}
              onBlur={() => { setTouched((p) => ({ ...p, email: true })); setErrors((p) => ({ ...p, email: validateWardenForm(f).email })); }}
              onChange={(e) => updateField("email", e.target.value)}
              className={errors.email && touched.email ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.email && touched.email && <p className="text-[11px] text-destructive font-medium">{errors.email}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warden-initial-password" className="text-xs font-medium text-foreground">
              Login Password <span className="text-destructive">*</span>
            </Label>
            <Input
              id="warden-initial-password"
              name="warden_initial_password"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={DEFAULT_WARDEN_PASSWORD}
              value={f.password}
              onBlur={() => { setTouched((p) => ({ ...p, password: true })); setErrors((p) => ({ ...p, password: validateWardenForm(f).password })); }}
              onChange={(e) => updateField("password", e.target.value)}
              className={errors.password && touched.password ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.password && touched.password ? (
              <p className="text-[11px] text-destructive font-medium">{errors.password}</p>
            ) : (
              <p className="text-[11px] text-muted-foreground">Default password is {DEFAULT_WARDEN_PASSWORD} (leave as-is or change, min 6 characters).</p>
            )}
          </div>
        </div>
      </div>

      {/* 2. Hostel Block Assignment */}
      <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <span className="text-xs font-bold text-foreground uppercase tracking-wider">
              2. Hostel Block Assignment <span className="text-destructive">*</span>
            </span>
          </div>
          <span className="rounded-full border bg-background px-2.5 py-0.5 text-[10px] font-medium text-foreground">Required</span>
        </div>

        <HostelBlockDropdownChecklist
          blocks={blocks}
          selectedIds={selectedBlocks}
          hasError={Boolean(errors.blockIds && touched.blockIds)}
          onChange={(ids) => {
            setSelectedBlocks(ids);
            setTouched((p) => ({ ...p, blockIds: true }));
            setErrors((p) => ({ ...p, blockIds: ids.length === 0 ? "Select at least one hostel block." : undefined }));
          }}
        />
        {errors.blockIds && touched.blockIds && <p className="text-[11px] text-destructive font-medium">{errors.blockIds}</p>}
      </div>

      {/* 3. Address */}
      <div className="space-y-2">
        <div className="flex items-center justify-between pb-1 border-b">
          <span className="text-xs font-bold text-foreground uppercase tracking-wider">3. Address</span>
          <span className="text-[10px] text-muted-foreground">Optional</span>
        </div>
        <Textarea
          rows={2}
          placeholder="Permanent residential address, street, town, pincode..."
          value={f.address}
          onChange={(e) => updateField("address", e.target.value)}
        />
      </div>

      {/* 4. Spouse / Guardian Details */}
      <div className="space-y-3 p-4 bg-muted/20 rounded-xl border">
        <div className="flex items-center justify-between pb-1 border-b border-border/60">
          <span className="text-xs font-bold text-foreground uppercase tracking-wider">4. Spouse / Guardian Details</span>
          <span className="text-[10px] text-muted-foreground">Optional</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="warden-sg-name" className="text-xs text-muted-foreground">Spouse / Guardian Name</Label>
            <Input
              id="warden-sg-name"
              placeholder="Name"
              value={f.spouseGuardianName}
              onChange={(e) => updateField("spouseGuardianName", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="warden-sg-phone" className="text-xs text-muted-foreground">Contact Phone (10 digits)</Label>
            <Input
              id="warden-sg-phone"
              type="tel"
              placeholder="10 digits"
              value={f.spouseGuardianPhone}
              onBlur={() => { setTouched((p) => ({ ...p, spouseGuardianPhone: true })); setErrors((p) => ({ ...p, spouseGuardianPhone: validateWardenForm(f).spouseGuardianPhone })); }}
              onChange={(e) => updateField("spouseGuardianPhone", e.target.value.replace(/\D/g, "").slice(0, 10))}
              className={errors.spouseGuardianPhone && touched.spouseGuardianPhone ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.spouseGuardianPhone && touched.spouseGuardianPhone && <p className="text-[11px] text-destructive font-medium">{errors.spouseGuardianPhone}</p>}
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-end gap-2 pt-3 border-t">
        <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting || isUploadingPhoto} className="gap-1.5 font-semibold">
          <CheckCircle2 className="h-4 w-4" />
          <span>{submitting ? "Appointing Warden..." : "Appoint Warden"}</span>
        </Button>
      </div>
    </form>
  );
}

function WardensTab({ mode, blocks, onChange }: { mode: HostelMode; blocks: BlockSummary[]; onChange: () => void }) {
  const wardens = useQuery({ queryKey: ["hostel", "wardens"], queryFn: () => api<{ wardens: Warden[] }>("/api/hostel/wardens") });
  const newWardenHref = mode === "admin" ? "/administration/hostel/wardens/new" : "/deputy-chief-warden/wardens/new";
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [search, setSearch] = useState("");
  const [assignWarden, setAssignWarden] = useState<Warden | null>(null);
  const [draftBlocks, setDraftBlocks] = useState<string[]>([]);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [detailWarden, setDetailWarden] = useState<Warden | null>(null);

  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const allWardens = wardens.data?.wardens ?? [];
  const term = search.trim().toLowerCase();
  const filteredWardens = allWardens.filter((w) => {
    if (statusFilter === "ACTIVE" && !w.isActive) return false;
    if (statusFilter === "INACTIVE" && w.isActive) return false;
    if (blockFilter === "UNASSIGNED" && w.blockIds.length > 0) return false;
    if (blockFilter !== "ALL" && blockFilter !== "UNASSIGNED" && !w.blockIds.includes(blockFilter)) return false;
    if (term) {
      const hay = `${w.name} ${w.email} ${w.mobile} ${w.aadhaar ?? ""}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });

  const openAssignPopup = (w: Warden) => {
    setAssignWarden(w);
    setDraftBlocks(w.blockIds);
  };

  const saveBlocks = async (w: Warden) => {
    setSavingUid(w.uid);
    try {
      await api(`/api/hostel/wardens/${w.uid}`, "PATCH", { blockIds: draftBlocks });
      toast({ title: "Assigned hostel blocks updated." });
      setAssignWarden(null);
      wardens.refetch();
      onChange();
    } catch (e) {
      fail(e);
    } finally {
      setSavingUid(null);
    }
  };

  const toggleActive = async (w: Warden) => {
    setSavingUid(w.uid);
    try {
      await api(`/api/hostel/wardens/${w.uid}`, "PATCH", { isActive: !w.isActive });
      toast({ title: w.isActive ? "Warden deactivated." : "Warden activated." });
      if (assignWarden?.uid === w.uid) setAssignWarden(null);
      wardens.refetch();
      onChange();
    } catch (e) {
      fail(e);
    } finally {
      setSavingUid(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3 flex-1">
          <div className="space-y-1.5">
            <Label htmlFor="warden-filter-block" className="text-xs text-muted-foreground">Hostel Block</Label>
            <Select value={blockFilter} onValueChange={setBlockFilter}>
              <SelectTrigger id="warden-filter-block" className="w-full sm:w-52 bg-background">
                <SelectValue placeholder="All Blocks" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Blocks</SelectItem>
                <SelectItem value="UNASSIGNED">Unassigned</SelectItem>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warden-filter-status" className="text-xs text-muted-foreground">Account Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as "ALL" | "ACTIVE" | "INACTIVE")}>
              <SelectTrigger id="warden-filter-status" className="w-full sm:w-40 bg-background">
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Status</SelectItem>
                <SelectItem value="ACTIVE">Active</SelectItem>
                <SelectItem value="INACTIVE">Inactive</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
            <Label htmlFor="warden-search" className="text-xs text-muted-foreground">Search Warden</Label>
            <Input
              id="warden-search"
              placeholder="Search name, email, mobile or Aadhaar"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <Button asChild>
          <Link href={newWardenHref}>
            <Plus className="h-4 w-4 mr-1.5" />
            Appoint Warden
          </Link>
        </Button>
      </div>

      {wardens.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{wardens.error instanceof Error ? wardens.error.message : "Unable to load wardens."}</span>
          <Button size="sm" variant="outline" onClick={() => wardens.refetch()}>Retry</Button>
        </div>
      )}

      <div className="rounded-xl border bg-card">
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <p className="font-semibold text-sm">
            Wardens ({filteredWardens.length}{allWardens.length !== filteredWardens.length ? ` of ${allWardens.length}` : ""})
          </p>
        </div>

        {filteredWardens.length > 0 ? (
          <div className="divide-y divide-border">
            {filteredWardens.map((w) => {
              const isSaving = savingUid === w.uid;

              return (
                <div key={w.uid} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-full bg-muted border flex items-center justify-center overflow-hidden shrink-0 text-xs font-semibold text-muted-foreground">
                        {w.photoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={w.photoUrl} alt={w.name} className="h-full w-full object-cover" />
                        ) : (
                          <span>{w.name.slice(0, 2).toUpperCase()}</span>
                        )}
                      </div>
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{w.name}</p>
                          <Badge variant={w.isActive ? "default" : "secondary"}>
                            {w.isActive ? "Active" : "Inactive"}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {[w.email, w.mobile, w.aadhaar ? `Aadhaar: ${w.aadhaar}` : ""].filter(Boolean).join(" · ")}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => setDetailWarden(w)}>
                        Details
                      </Button>
                      {w.isActive && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isSaving}
                          onClick={() => openAssignPopup(w)}
                        >
                          <Pencil className="h-3.5 w-3.5 mr-1.5" />
                          Assign Blocks
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isSaving}
                        onClick={() => toggleActive(w)}
                      >
                        {w.isActive ? "Deactivate" : "Activate"}
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-muted-foreground">Assigned Hostels:</span>
                    {w.blockIds.length > 0 ? (
                      w.blockIds.map((bid) => {
                        const blk = blockMap.get(bid);
                        return (
                          <Badge key={bid} variant="outline" className="font-normal">
                            {blk ? `${blk.name} (${blk.gender === "BOYS" ? "Boys" : "Girls"})` : bid}
                          </Badge>
                        );
                      })
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {w.isActive ? "No hostel blocks assigned" : "Unassigned while inactive"}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : !wardens.isLoading && !wardens.isError ? (
          <p className="p-4 text-sm text-muted-foreground">
            {allWardens.length === 0 ? "No wardens appointed yet." : "No wardens match the current filters."}
          </p>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">Loading wardens...</p>
        )}
      </div>

      <Dialog open={!!assignWarden} onOpenChange={(o) => !o && !savingUid && setAssignWarden(null)}>
        <DialogContent className="sm:max-w-lg overflow-visible">
          <DialogHeader>
            <DialogTitle>Assign Hostel Blocks — {assignWarden?.name ?? ""}</DialogTitle>
            <DialogDescription>Select one or more hostel blocks for this warden.</DialogDescription>
          </DialogHeader>
          {assignWarden && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Hostel Blocks</Label>
                <HostelBlockDropdownChecklist
                  blocks={blocks}
                  selectedIds={draftBlocks}
                  onChange={setDraftBlocks}
                  insideDialog
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t">
                <Button
                  type="button"
                  variant="outline"
                  disabled={savingUid === assignWarden.uid}
                  onClick={() => setAssignWarden(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={savingUid === assignWarden.uid}
                  onClick={() => saveBlocks(assignWarden)}
                >
                  {savingUid === assignWarden.uid ? "Saving..." : "Save Assignment"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!detailWarden} onOpenChange={(o) => !o && setDetailWarden(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detailWarden?.name ?? "Warden Details"}</DialogTitle>
            <DialogDescription>Warden profile and hostel block assignments.</DialogDescription>
          </DialogHeader>
          {detailWarden && (
            <div className="space-y-4 text-sm">
              <div className="flex items-center gap-3 pb-3 border-b">
                <div className="h-16 w-16 rounded-full bg-muted border flex items-center justify-center overflow-hidden shrink-0 text-sm font-semibold text-muted-foreground">
                  {detailWarden.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={detailWarden.photoUrl} alt={detailWarden.name} className="h-full w-full object-cover" />
                  ) : (
                    <span>{detailWarden.name.slice(0, 2).toUpperCase()}</span>
                  )}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-base">{detailWarden.name}</p>
                    <Badge variant={detailWarden.isActive ? "default" : "secondary"}>
                      {detailWarden.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{detailWarden.email} · {detailWarden.mobile}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div><p className="text-muted-foreground">Father&rsquo;s Name</p><p className="font-medium">{detailWarden.fatherName || "—"}</p></div>
                <div><p className="text-muted-foreground">Aadhaar Number</p><p className="font-medium font-mono">{detailWarden.aadhaar || "—"}</p></div>
                <div><p className="text-muted-foreground">Date of Joining</p><p className="font-medium">{detailWarden.dateOfJoining ? detailWarden.dateOfJoining.split("-").reverse().join("/") : "—"}</p></div>
                <div className="sm:col-span-2"><p className="text-muted-foreground">Address</p><p className="font-medium whitespace-pre-wrap">{detailWarden.address || "—"}</p></div>
                <div><p className="text-muted-foreground">Spouse / Guardian Name</p><p className="font-medium">{detailWarden.spouseGuardianName || "—"}</p></div>
                <div><p className="text-muted-foreground">Spouse / Guardian Mobile</p><p className="font-medium">{detailWarden.spouseGuardianPhone || "—"}</p></div>
              </div>

              <div className="space-y-1.5 pt-2 border-t">
                <p className="text-xs text-muted-foreground">Assigned Hostels</p>
                <div className="flex flex-wrap gap-1.5">
                  {detailWarden.blockIds.length > 0 ? (
                    detailWarden.blockIds.map((bid) => {
                      const blk = blockMap.get(bid);
                      return (
                        <Badge key={bid} variant="outline" className="font-normal">
                          {blk ? `${blk.name} (${blk.gender === "BOYS" ? "Boys" : "Girls"})` : bid}
                        </Badge>
                      );
                    })
                  ) : (
                    <span className="text-xs text-muted-foreground">No hostel blocks assigned</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RepsTab({
  mode,
  blocks,
  colleges,
  collegeName,
  onChange,
  assignOpen,
  onAssignOpenChange,
}: {
  mode: HostelMode;
  blocks: BlockSummary[];
  colleges: { id: string; name: string }[];
  collegeName: (id: string) => string;
  onChange: () => void;
  assignOpen: boolean;
  onAssignOpenChange: (open: boolean) => void;
}) {
  const reps = useQuery({ queryKey: ["hostel", "reps"], queryFn: () => api<{ reps: HostelRep[] }>("/api/hostel/reps") });
  const [blockFilter, setBlockFilter] = useState("");
  const [hrSearch, setHrSearch] = useState("");
  const [collegeId, setCollegeId] = useState("");
  const [assignBlockId, setAssignBlockId] = useState("");
  const [q, setQ] = useState("");
  const cid = collegeId;
  const effectiveAssignBlock = assignBlockId;
  const qTrim = useDebouncedValue(q.trim());
  const hasCandidateQuery = assignOpen && Boolean(cid) && (Boolean(effectiveAssignBlock) || qTrim.length >= 2);
  const placed = useQuery({
    queryKey: ["hostel", "placed", "hr-candidates", cid, effectiveAssignBlock, qTrim],
    enabled: hasCandidateQuery,
    queryFn: () => {
      const p = new URLSearchParams({ collegeId: cid, limit: "50" });
      if (effectiveAssignBlock && effectiveAssignBlock !== "ALL") p.set("blockId", effectiveAssignBlock);
      if (qTrim) p.set("q", qTrim);
      return api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?${p.toString()}`);
    },
  });
  const allReps = reps.data?.reps ?? [];
  const repIds = new Set(allReps.map((r) => r.id));
  const blockName = (id: string) => blocks.find((b) => b.id === id)?.name ?? "";
  const act = async (method: "POST" | "DELETE", collegeId: string, studentId: string) => { try { await api("/api/hostel/reps", method, { collegeId, studentId }); toast({ title: method === "POST" ? "Representative appointed." : "Representative removed." }); onChange(); reps.refetch(); } catch (e) { fail(e); } };
  const detailHref = (cId: string, sId: string) => `${detailBase(mode)}/${cId}/${sId}`;

  const hrTerm = hrSearch.trim().toLowerCase();
  const filteredReps = allReps.filter((r) => {
    if (blockFilter && blockFilter !== "ALL" && r.blockId !== blockFilter) return false;
    if (hrTerm) {
      const hay = `${r.name} ${r.regdNo} ${collegeName(r.collegeId)} ${blockName(r.blockId)}`.toLowerCase();
      if (!hay.includes(hrTerm)) return false;
    }
    return true;
  });

  const term = qTrim.toLowerCase();
  const candidates = hasCandidateQuery
    ? (placed.data?.allotments ?? [])
        .filter((a) => !repIds.has(a.id))
        .filter((a) => !effectiveAssignBlock || effectiveAssignBlock === "ALL" || a.blockId === effectiveAssignBlock)
        .filter((a) => !term || a.name.toLowerCase().includes(term) || a.regdNo.toLowerCase().includes(term))
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor="reps-filter-block" className="text-xs text-muted-foreground">Hostel Block</Label>
          <Select
            value={blockFilter}
            onValueChange={(v) => {
              setBlockFilter(v);
              setAssignBlockId(v);
            }}
          >
            <SelectTrigger id="reps-filter-block" className="w-full sm:w-56 bg-background">
              <SelectValue placeholder="Select Hostel Block" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Blocks</SelectItem>
              {blocks.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
          <Label htmlFor="reps-filter-search" className="text-xs text-muted-foreground">Search HR</Label>
          <Input
            id="reps-filter-search"
            placeholder="Search by name, Regd. No or college"
            value={hrSearch}
            onChange={(e) => setHrSearch(e.target.value)}
          />
        </div>
      </div>

      {reps.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{reps.error instanceof Error ? reps.error.message : "Unable to load hostel representatives."}</span>
          <Button size="sm" variant="outline" onClick={() => reps.refetch()}>Retry</Button>
        </div>
      )}

      <div className="rounded-xl border bg-card p-4 space-y-3">
        <p className="font-semibold">
          Current Representatives ({filteredReps.length}{allReps.length !== filteredReps.length ? ` of ${allReps.length}` : ""})
        </p>
        {filteredReps.length > 0 ? (
          <div className="divide-y divide-border">
            {filteredReps.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <div>
                  <Link href={detailHref(r.collegeId, r.studentId)} className="font-medium text-primary hover:underline">{r.name}</Link>
                  {[r.regdNo, collegeName(r.collegeId), blockName(r.blockId)].filter(Boolean).length > 0 && (
                    <span className="text-muted-foreground">
                      {" · "}
                      {[r.regdNo, collegeName(r.collegeId), blockName(r.blockId)].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" asChild><Link href={detailHref(r.collegeId, r.studentId)}>Details</Link></Button>
                  <Button size="sm" variant="outline" onClick={() => act("DELETE", r.collegeId, r.studentId)}>Remove</Button>
                </div>
              </div>
            ))}
          </div>
        ) : !reps.isError ? (
          <p className="text-sm text-muted-foreground">
            {reps.isLoading
              ? "Loading..."
              : allReps.length === 0
                ? "No representatives yet."
                : "No hostel representatives match the selected block or search."}
          </p>
        ) : null}
      </div>

      <Dialog
        open={assignOpen}
        onOpenChange={(open) => {
          if (open) setAssignBlockId(blockFilter);
          onAssignOpenChange(open);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Assign HR (Hostel Representative)</DialogTitle>
            <DialogDescription>Select a college and block to view allotted hostel students and appoint a Hostel Representative.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              {colleges.length > 0 && (
                <div className="space-y-1.5 flex-1 min-w-[180px]">
                  <Label htmlFor="reps-college" className="text-xs text-muted-foreground">College</Label>
                  <Select value={cid} onValueChange={setCollegeId}>
                    <SelectTrigger id="reps-college" className="w-full bg-background">
                      <SelectValue placeholder="Select a college" />
                    </SelectTrigger>
                    <SelectContent>
                      {colleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1.5 flex-1 min-w-[170px]">
                <Label htmlFor="reps-assign-block" className="text-xs text-muted-foreground">Hostel Block</Label>
                <Select value={effectiveAssignBlock} onValueChange={setAssignBlockId}>
                  <SelectTrigger id="reps-assign-block" className="w-full bg-background">
                    <SelectValue placeholder="Select Hostel Block" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Blocks</SelectItem>
                    {blocks.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 flex-1 min-w-[180px]">
                <Label htmlFor="reps-search" className="text-xs text-muted-foreground">Search Student</Label>
                <Input id="reps-search" placeholder="Search by name or Regd. No" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            </div>

            {candidates.length > 0 ? (
              <div className="max-h-[50vh] overflow-y-auto divide-y divide-border rounded-lg border px-3">
                {candidates.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div>
                      <Link href={detailHref(a.collegeId, a.studentId)} className="font-medium text-primary hover:underline">{a.name}</Link>
                      {[a.regdNo, blockName(a.blockId), `Bed ${a.bedNo}`].filter(Boolean).length > 0 && (
                        <span className="text-muted-foreground">
                          {" · "}
                          {[a.regdNo, blockName(a.blockId), `Bed ${a.bedNo}`].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" asChild><Link href={detailHref(a.collegeId, a.studentId)}>Details</Link></Button>
                      <Button size="sm" onClick={() => act("POST", a.collegeId, a.studentId)}>Appoint</Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground py-4 text-center border rounded-lg">
                {!hasCandidateQuery
                  ? "Select a college and block (or search name / Regd. No) to load eligible hostel students."
                  : placed.isLoading
                    ? "Loading..."
                    : "No eligible hostel students match the selected filters."}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
