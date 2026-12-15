"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { HostelAllotment, HostelRep, HostelRoom } from "@/types/hostel";
import type { BlockSummary } from "@/lib/hostel/server";
import { HOSTEL_ATTENDANCE_ENABLED } from "@/lib/hostel/rules";
import { AllotmentExcelImport, RoomExcelImport } from "./HostelBulkImport";
import { BlockGeofenceDialog } from "./BlockGeofenceDialog";
import { CaretakersTab } from "./CaretakersTab";
import { HostelAttendanceTab } from "./HostelAttendanceTab";
import { AssetManagementTab } from "./AssetManagementTab";
import { IncidentReportsTab } from "./IncidentReportsTab";

export type HostelMode = "admin" | "dcw" | "warden";
export type HostelTab = "overview" | "rooms" | "allot" | "caretakers" | "assets" | "incidents" | "attendance" | "wardens" | "reps";
type Warden = { uid: string; name: string; email: string; mobile: string; isActive: boolean; blockIds: string[] };
type Pick = { id: string; name: string; regdNo: string; gender: string; course: string; year: number | null; department: string };

const detailBase = (mode: HostelMode) =>
  mode === "admin" ? "/administration/hostel/students" : mode === "dcw" ? "/deputy-chief-warden/students" : "/warden/students";

const sel = "h-9 rounded-md border bg-background px-2 text-sm";
const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

function Stat({ label, value }: { label: string; value: number | string }) {
  return <div className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="text-2xl font-semibold">{value}</p></div>;
}

export function HostelConsole({
  mode,
  section,
  sections,
}: {
  mode: HostelMode;
  section?: HostelTab;
  sections?: HostelTab[];
}) {
  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ["hostel"] }); };

  const allTabs: [HostelTab, string][] = [
    ["overview", "Overview"],
    ["rooms", "Blocks & Rooms"],
    ["allot", "Allot Students"],
    ...(HOSTEL_ATTENDANCE_ENABLED ? ([["attendance", "Attendance"]] as [HostelTab, string][]) : []),
    ["caretakers", "Caretakers & Ayahs"],
    ["assets", "Asset Management"],
    ["incidents", "Incident Reports"],
    ...(mode !== "warden" ? ([["wardens", "Wardens"]] as [HostelTab, string][]) : []),
    ["reps", "Hostel Representatives"],
  ];

  const allowedKeys = section ? [section] : sections?.length ? sections : null;
  const tabs = allowedKeys ? allTabs.filter(([k]) => allowedKeys.includes(k)) : allTabs;
  const [pickedTab, setTab] = useState<HostelTab>(tabs[0]?.[0] ?? "overview");
  const tab = tabs.some(([k]) => k === pickedTab) ? pickedTab : (tabs[0]?.[0] ?? "overview");

  const overview = useQuery({ queryKey: ["hostel", "overview"], refetchOnMount: "always", queryFn: () => api<{ blocks: BlockSummary[]; totals: Record<string, number>; byCollege: Record<string, number> }>("/api/hostel/overview") });
  const colleges = useQuery({ queryKey: ["hostel", "colleges"], refetchOnMount: "always", queryFn: () => api<{ colleges: { id: string; name: string }[] }>("/api/hostel/colleges") });
  const blocks = overview.data?.blocks ?? [];
  const collegeName = (id: string) => colleges.data?.colleges.find((c) => c.id === id)?.name ?? id;

  return (
    <div className="space-y-5">
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {tabs.map(([k, label]) => (
            <Button key={k} size="sm" variant={tab === k ? "default" : "outline"} onClick={() => setTab(k)}>{label}</Button>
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
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Blocks" value={overview.data?.totals.blocks ?? 0} />
            <Stat label="Rooms" value={overview.data?.totals.rooms ?? 0} />
            <Stat label="Beds" value={overview.data?.totals.beds ?? 0} />
            <Stat label="Occupied" value={overview.data?.totals.occupied ?? 0} />
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {blocks.map((b) => (
              <div key={b.id} className="rounded-xl border bg-card p-4 space-y-1">
                <div className="flex items-center justify-between"><p className="font-semibold">{b.name}</p><Badge variant="outline">{b.gender === "BOYS" ? "Boys" : "Girls"}</Badge></div>
                <p className="text-sm text-muted-foreground">{b.floors} floors · {b.rooms} rooms · {b.acBeds} AC beds</p>
                <p className="text-sm">{b.occupied} of {b.beds} beds filled</p>
                <div className="h-2 rounded bg-muted"><div className="h-2 rounded bg-primary" style={{ width: `${b.beds ? Math.round((b.occupied / b.beds) * 100) : 0}%` }} /></div>
              </div>
            ))}
            {!blocks.length && <p className="text-sm text-muted-foreground">{overview.isLoading ? "Loading..." : "No blocks yet."}</p>}
          </div>
          {Object.keys(overview.data?.byCollege ?? {}).length > 0 && (
            <div className="rounded-xl border bg-card p-4">
              <p className="mb-2 font-semibold">Students by College</p>
              {Object.entries(overview.data!.byCollege).map(([id, n]) => <p key={id} className="text-sm">{collegeName(id)}: {n}</p>)}
            </div>
          )}
        </>
      )}
      {tab === "rooms" && <RoomsTab mode={mode} blocks={blocks} onChange={refresh} />}
      {tab === "allot" && <AllotTab mode={mode} blocks={blocks} colleges={colleges.data?.colleges ?? []} onChange={refresh} />}
      {HOSTEL_ATTENDANCE_ENABLED && tab === "attendance" && <HostelAttendanceTab mode={mode} blocks={blocks} detailBase={detailBase(mode)} />}
      {tab === "caretakers" && <CaretakersTab mode={mode} blocks={blocks} />}
      {tab === "assets" && <AssetManagementTab mode={mode} blocks={blocks} />}
      {tab === "incidents" && <IncidentReportsTab mode={mode} blocks={blocks} colleges={colleges.data?.colleges ?? []} detailBase={detailBase(mode)} />}
      {tab === "wardens" && mode !== "warden" && <WardensTab blocks={blocks} onChange={refresh} />}
      {tab === "reps" && <RepsTab mode={mode} colleges={colleges.data?.colleges ?? []} collegeName={collegeName} onChange={refresh} />}
    </div>
  );
}

function RoomsTab({ mode, blocks, onChange }: { mode: HostelMode; blocks: BlockSummary[]; onChange: () => void }) {
  const canBuild = mode === "admin";
  const [blockId, setBlockId] = useState("");
  const current = blocks.find((b) => b.id === blockId) ?? blocks[0];
  const rooms = useQuery({ queryKey: ["hostel", "rooms", current?.id], enabled: !!current, queryFn: () => api<{ rooms: HostelRoom[] }>(`/api/hostel/rooms?blockId=${current!.id}`) });
  const allots = useQuery({ queryKey: ["hostel", "allots", current?.id], enabled: !!current, queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?blockId=${current!.id}`) });
  const [nb, setNb] = useState({ name: "", code: "", gender: "BOYS", floors: "4" });
  const [fill, setFill] = useState({ floor: "0", count: "10", beds: "4", ac: false });
  const [geoOpen, setGeoOpen] = useState(false);
  const done = () => { onChange(); rooms.refetch(); };
  const byFloor = new Map<number, HostelRoom[]>();
  for (const r of rooms.data?.rooms ?? []) byFloor.set(r.floor, [...(byFloor.get(r.floor) ?? []), r]);
  const filled = (roomId: string) => (allots.data?.allotments ?? []).filter((a) => a.roomId === roomId).length;

  return (
    <div className="space-y-5">
      {canBuild && (
        <>
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <p className="font-semibold">Add a Block</p>
            <div className="grid gap-2 md:grid-cols-5">
              <Input placeholder="Name" value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} />
              <Input placeholder="Code" value={nb.code} onChange={(e) => setNb({ ...nb, code: e.target.value })} />
              <select className={sel} value={nb.gender} onChange={(e) => setNb({ ...nb, gender: e.target.value })}><option value="BOYS">Boys</option><option value="GIRLS">Girls</option></select>
              <Input type="number" min={1} placeholder="Floors" value={nb.floors} onChange={(e) => setNb({ ...nb, floors: e.target.value })} />
              <Button onClick={async () => { try { await api("/api/hostel/blocks", "POST", { ...nb, floors: Number(nb.floors) }); toast({ title: "Block added." }); setNb({ ...nb, name: "", code: "" }); onChange(); } catch (e) { fail(e); } }}>Add Block</Button>
            </div>
          </div>
          <RoomExcelImport blockId={current?.id} onImported={done} />
        </>
      )}
      {current && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select className={sel} value={current.id} onChange={(e) => setBlockId(e.target.value)}>{blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
            <span className="text-sm text-muted-foreground">{current.occupied} of {current.beds} beds filled</span>
            {HOSTEL_ATTENDANCE_ENABLED && (
              <>
                <Badge variant={current.geofence ? "outline" : "secondary"}>
                  {current.geofence ? `Location set (${current.geofence.shape})` : "No location boundary"}
                </Badge>
                {canBuild && (
                  <Button size="sm" variant="outline" onClick={() => setGeoOpen(true)}>
                    Location Boundary
                  </Button>
                )}
              </>
            )}
          </div>
          {HOSTEL_ATTENDANCE_ENABLED && geoOpen && canBuild && (
            <BlockGeofenceDialog block={current} onClose={() => setGeoOpen(false)} onSaved={() => { setGeoOpen(false); onChange(); }} />
          )}
          {canBuild && (
            <div className="rounded-xl border bg-card p-4 space-y-2">
              <p className="font-semibold">Add Rooms to a Floor</p>
              <div className="grid gap-2 md:grid-cols-5">
                <select className={sel} value={fill.floor} onChange={(e) => setFill({ ...fill, floor: e.target.value })}>{Array.from({ length: current.floors }, (_, i) => <option key={i} value={i}>{i === 0 ? "Ground Floor" : `Floor ${i}`}</option>)}</select>
                <Input type="number" min={1} placeholder="Rooms" value={fill.count} onChange={(e) => setFill({ ...fill, count: e.target.value })} />
                <Input type="number" min={1} placeholder="Beds per room" value={fill.beds} onChange={(e) => setFill({ ...fill, beds: e.target.value })} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={fill.ac} onChange={(e) => setFill({ ...fill, ac: e.target.checked })} />AC Rooms</label>
                <Button onClick={async () => { try { await api("/api/hostel/rooms", "POST", { blockId: current.id, floorFill: { floor: Number(fill.floor), count: Number(fill.count), beds: Number(fill.beds), ac: fill.ac } }); toast({ title: "Rooms added." }); done(); } catch (e) { fail(e); } }}>Add Rooms</Button>
              </div>
            </div>
          )}
          {[...byFloor.keys()].sort((a, b) => a - b).map((f) => (
            <div key={f} className="space-y-2">
              <p className="font-semibold">{f === 0 ? "Ground Floor" : `Floor ${f}`}</p>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4 lg:grid-cols-6">
                {byFloor.get(f)!.sort((a, b) => a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true })).map((r) => (
                  <div key={r.id} className={`rounded-lg border p-2 text-sm ${r.active ? "" : "opacity-50"}`}>
                    <div className="flex items-center justify-between"><span className="font-medium">{r.roomNo}</span><Badge variant="outline">{r.ac ? "AC" : "Non-AC"}</Badge></div>
                    <p className="text-xs text-muted-foreground">{filled(r.id)} of {r.beds} beds</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!byFloor.size && !rooms.isLoading && <p className="text-sm text-muted-foreground">No rooms yet.</p>}
        </>
      )}
      {!current && <p className="text-sm text-muted-foreground">No blocks yet.</p>}
    </div>
  );
}

function AllotTab({ mode, blocks, colleges, onChange }: { mode: HostelMode; blocks: BlockSummary[]; colleges: { id: string; name: string }[]; onChange: () => void }) {
  const [collegeId, setCollegeId] = useState("");
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<Pick | null>(null);
  const cid = collegeId || colleges[0]?.id || "";
  const free = useQuery({ queryKey: ["hostel", "free", cid, q], enabled: !!cid, queryFn: () => api<{ students: Pick[] }>(`/api/hostel/students?collegeId=${cid}&q=${encodeURIComponent(q)}`) });
  const placed = useQuery({ queryKey: ["hostel", "placed", cid], enabled: !!cid, queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?collegeId=${cid}`) });
  const blockName = (id: string) => blocks.find((b) => b.id === id)?.name ?? "";
  const [moving, setMoving] = useState<HostelAllotment | null>(null);
  const reload = () => { onChange(); free.refetch(); placed.refetch(); };
  const detailHref = (cId: string, sId: string) => `${detailBase(mode)}/${cId}/${sId}`;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <select className={sel} value={cid} onChange={(e) => setCollegeId(e.target.value)}>{colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <Input className="max-w-xs" placeholder="Search by name or Regd. No" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <AllotmentExcelImport collegeId={cid} onImported={reload} />
      <div className="rounded-xl border bg-card p-4">
        <p className="mb-2 font-semibold">Hostel Students Without a Room ({free.data?.students.length ?? 0})</p>
        <div className="divide-y">
          {(free.data?.students ?? []).map((s) => (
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
          {!free.data?.students.length && <p className="text-sm text-muted-foreground">{free.isLoading ? "Loading..." : "Every hostel student of this college has a room."}</p>}
        </div>
      </div>
      <div className="rounded-xl border bg-card p-4">
        <p className="mb-2 font-semibold">Students With a Room ({placed.data?.allotments.length ?? 0})</p>
        <div className="divide-y">
          {(placed.data?.allotments ?? []).map((a) => (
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
        </div>
      </div>
      {target && <BedDialog title={`Allot Room to ${target.name}`} blocks={blocks} gender={target.gender} onClose={() => setTarget(null)} onPick={async (roomId, bedNo) => { await api("/api/hostel/allotments", "POST", { action: "ALLOT", collegeId: cid, studentId: target.id, roomId, bedNo }); toast({ title: "Room allotted." }); setTarget(null); reload(); }} />}
      {moving && <BedDialog title={`Move ${moving.name}`} blocks={blocks} gender={moving.gender} onClose={() => setMoving(null)} onPick={async (roomId, bedNo) => { await api("/api/hostel/allotments", "POST", { action: "MOVE", collegeId: moving.collegeId, studentId: moving.studentId, roomId, bedNo }); toast({ title: "Room changed." }); setMoving(null); reload(); }} />}
    </div>
  );
}

function BedDialog({ title, blocks, gender, onClose, onPick }: { title: string; blocks: BlockSummary[]; gender: string; onClose: () => void; onPick: (roomId: string, bedNo: number) => Promise<void> }) {
  const want = /^f/i.test(gender) ? "GIRLS" : /^m/i.test(gender) ? "BOYS" : "";
  const usable = blocks.filter((b) => b.active && (!want || b.gender === want));
  const [blockId, setBlockId] = useState(usable[0]?.id ?? "");
  const [roomId, setRoomId] = useState("");
  const [bedNo, setBedNo] = useState("1");
  const [busy, setBusy] = useState(false);
  const rooms = useQuery({ queryKey: ["hostel", "rooms", blockId], enabled: !!blockId, queryFn: () => api<{ rooms: HostelRoom[] }>(`/api/hostel/rooms?blockId=${blockId}`) });
  const allots = useQuery({ queryKey: ["hostel", "allots", blockId], enabled: !!blockId, queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?blockId=${blockId}`) });
  const list = (rooms.data?.rooms ?? []).filter((r) => r.active).sort((a, b) => a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));
  const room = list.find((r) => r.id === roomId);
  const taken = new Set((allots.data?.allotments ?? []).filter((a) => a.roomId === roomId).map((a) => a.bedNo));
  const freeBeds = room ? Array.from({ length: room.beds }, (_, i) => i + 1).filter((n) => !taken.has(n)) : [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <select className={`${sel} w-full`} value={blockId} onChange={(e) => { setBlockId(e.target.value); setRoomId(""); }}>{usable.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})</option>)}</select>
          <select className={`${sel} w-full`} value={roomId} onChange={(e) => { setRoomId(e.target.value); setBedNo(""); }}>
            <option value="">Select a room</option>
            {list.map((r) => <option key={r.id} value={r.id}>{r.roomNo} · {r.ac ? "AC" : "Non-AC"} · Floor {r.floor}</option>)}
          </select>
          {room && <select className={`${sel} w-full`} value={bedNo} onChange={(e) => setBedNo(e.target.value)}><option value="">Select a bed</option>{freeBeds.map((n) => <option key={n} value={n}>Bed {n}</option>)}</select>}
          {room && !freeBeds.length && <p className="text-sm text-muted-foreground">Every bed in this room is taken.</p>}
          <Button disabled={!roomId || !bedNo || busy} onClick={async () => { setBusy(true); try { await onPick(roomId, Number(bedNo)); } catch (e) { fail(e); } finally { setBusy(false); } }}>Confirm</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function WardensTab({ blocks, onChange }: { blocks: BlockSummary[]; onChange: () => void }) {
  const wardens = useQuery({ queryKey: ["hostel", "wardens"], queryFn: () => api<{ wardens: Warden[] }>("/api/hostel/wardens") });
  const [f, setF] = useState({ name: "", mobile: "", email: "", password: "" });
  const save = async (w: Warden, blockIds: string[]) => { try { await api(`/api/hostel/wardens/${w.uid}`, "PATCH", { blockIds }); toast({ title: "Blocks updated." }); wardens.refetch(); onChange(); } catch (e) { fail(e); } };
  return (
    <div className="space-y-5">
      <div className="rounded-xl border bg-card p-4 space-y-2">
        <p className="font-semibold">Appoint a Warden</p>
        <div className="grid gap-2 md:grid-cols-5">
          <Input placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          <Input placeholder="Mobile" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} />
          <Input placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          <Input type="password" placeholder="Password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
          <Button onClick={async () => { try { await api("/api/hostel/wardens", "POST", f); toast({ title: "Warden appointed." }); setF({ name: "", mobile: "", email: "", password: "" }); wardens.refetch(); } catch (e) { fail(e); } }}>Appoint</Button>
        </div>
      </div>
      {(wardens.data?.wardens ?? []).map((w) => (
        <div key={w.uid} className="rounded-xl border bg-card p-4 space-y-2">
          <div className="flex items-center justify-between"><p className="font-semibold">{w.name}</p><span className="text-xs text-muted-foreground">{w.email} · {w.mobile}</span></div>
          <p className="text-sm text-muted-foreground">Blocks</p>
          <div className="flex flex-wrap gap-3">
            {blocks.map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={w.blockIds.includes(b.id)} onChange={(e) => save(w, e.target.checked ? [...w.blockIds, b.id] : w.blockIds.filter((x) => x !== b.id))} />{b.name}
              </label>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function RepsTab({ mode, colleges, collegeName, onChange }: { mode: HostelMode; colleges: { id: string; name: string }[]; collegeName: (id: string) => string; onChange: () => void }) {
  const reps = useQuery({ queryKey: ["hostel", "reps"], refetchOnMount: "always", queryFn: () => api<{ reps: HostelRep[] }>("/api/hostel/reps") });
  const [collegeId, setCollegeId] = useState("");
  const cid = collegeId || colleges[0]?.id || "";
  const placed = useQuery({ queryKey: ["hostel", "placed", cid], enabled: !!cid, refetchOnMount: "always", queryFn: () => api<{ allotments: HostelAllotment[] }>(`/api/hostel/allotments?collegeId=${cid}`) });
  const repIds = new Set((reps.data?.reps ?? []).map((r) => r.id));
  const act = async (method: "POST" | "DELETE", collegeId: string, studentId: string) => { try { await api("/api/hostel/reps", method, { collegeId, studentId }); toast({ title: method === "POST" ? "Representative appointed." : "Representative removed." }); onChange(); reps.refetch(); } catch (e) { fail(e); } };
  const detailHref = (cId: string, sId: string) => `${detailBase(mode)}/${cId}/${sId}`;
  return (
    <div className="space-y-5">
      {reps.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{reps.error instanceof Error ? reps.error.message : "Unable to load hostel representatives."}</span>
          <Button size="sm" variant="outline" onClick={() => reps.refetch()}>Retry</Button>
        </div>
      )}
      <div className="rounded-xl border bg-card p-4">
        <p className="mb-2 font-semibold">Current Representatives</p>
        {(reps.data?.reps ?? []).map((r) => (
          <div key={r.id} className="flex items-center justify-between py-1 text-sm">
            <span>
              <Link href={detailHref(r.collegeId, r.studentId)} className="font-medium text-primary hover:underline">{r.name}</Link>
              {[r.regdNo, collegeName(r.collegeId)].filter(Boolean).length > 0 && ` · ${[r.regdNo, collegeName(r.collegeId)].filter(Boolean).join(" · ")}`}
            </span>
            <Button size="sm" variant="outline" onClick={() => act("DELETE", r.collegeId, r.studentId)}>Remove</Button>
          </div>
        ))}
        {!reps.data?.reps.length && !reps.isError && <p className="text-sm text-muted-foreground">{reps.isLoading ? "Loading..." : "No representatives yet."}</p>}
      </div>
      <div className="rounded-xl border bg-card p-4 space-y-2">
        <p className="font-semibold">Appoint From Students in the Hostel</p>
        <select className={sel} value={cid} onChange={(e) => setCollegeId(e.target.value)}>{colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {(placed.data?.allotments ?? []).filter((a) => !repIds.has(a.id)).map((a) => (
          <div key={a.id} className="flex items-center justify-between py-1 text-sm">
            <span>
              <Link href={detailHref(a.collegeId, a.studentId)} className="font-medium text-primary hover:underline">{a.name}</Link>
              {a.regdNo ? ` · ${a.regdNo}` : ""}
            </span>
            <Button size="sm" onClick={() => act("POST", a.collegeId, a.studentId)}>Appoint</Button>
          </div>
        ))}
      </div>
    </div>
  );
}
