"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { Camera, CheckCircle2, Plus, Shield, UploadCloud, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar } from "@/components/shared/Avatar";
import { CameraCaptureModal } from "@/components/shared/CameraCaptureModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelCaretaker, HostelCaretakerAssignmentScope, HostelCaretakerLeave, HostelRoom, HostelSupportRole } from "@/types/hostel";
import type { HostelMode } from "./HostelConsole";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

function assignmentSummary(c: HostelCaretaker, blockName: string, roomMap: Map<string, HostelRoom>): string {
  if (c.assignment.scope === "BLOCK") return `${blockName} (All rooms)`;
  if (c.assignment.scope === "FLOORS") {
    const fls = c.assignment.floors.map((f) => (f === 0 ? "Ground" : `Floor ${f}`)).join(", ");
    return `${blockName} · Floors: ${fls || "None"}`;
  }
  const rms = c.assignment.roomIds.map((id) => roomMap.get(id)?.roomNo ?? id).join(", ");
  return `${blockName} · Rooms: ${rms || "None"}`;
}

type CaretakerFormField =
  | "name"
  | "fatherName"
  | "mobile"
  | "aadharNumber"
  | "dateOfJoining"
  | "address"
  | "spouseGuardianName"
  | "spouseGuardianPhone"
  | "blockId";
type CaretakerFormErrors = Partial<Record<CaretakerFormField | "assignment", string>>;

function validateCaretakerForm(
  f: Record<CaretakerFormField, string>,
  scope: HostelCaretakerAssignmentScope,
  floors: number[],
  roomIds: string[],
): CaretakerFormErrors {
  const err: CaretakerFormErrors = {};
  if (!(f.name ?? "").trim()) err.name = "Full name is required.";
  else if ((f.name ?? "").trim().length < 2) err.name = "Name must be at least 2 characters.";
  if (!/^[6-9]\d{9}$/.test((f.mobile ?? "").trim())) err.mobile = "Enter a valid 10-digit mobile number (starts with 6-9).";
  if (!/^\d{12}$/.test((f.aadharNumber ?? "").trim())) err.aadharNumber = "Aadhaar must be exactly 12 numeric digits.";
  if (!(f.dateOfJoining ?? "").trim()) err.dateOfJoining = "Date of Joining is required.";
  if (!(f.blockId ?? "").trim()) err.blockId = "Select the assigned hostel block.";
  if (scope === "FLOORS" && floors.length === 0) err.assignment = "Select at least one floor.";
  if (scope === "ROOMS" && roomIds.length === 0) err.assignment = "Select at least one room.";
  const sgPhone = (f.spouseGuardianPhone ?? "").trim();
  if (sgPhone && !/^[6-9]\d{9}$/.test(sgPhone)) {
    err.spouseGuardianPhone = "Spouse/guardian phone must be a valid 10-digit number.";
  }
  return err;
}

export function CaretakerRegistrationForm({
  blocks,
  rooms,
  edit,
  onCancel,
  onSaved,
}: {
  blocks: BlockSummary[];
  rooms: HostelRoom[];
  edit?: HostelCaretaker;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState<Record<CaretakerFormField, string>>({
    name: edit?.name ?? "",
    fatherName: edit?.fatherName ?? "",
    mobile: edit?.mobile ?? "",
    aadharNumber: edit?.aadharNumber ?? "",
    dateOfJoining: edit?.dateOfJoining ?? "",
    address: edit?.address ?? "",
    spouseGuardianName: edit?.spouseGuardianName ?? "",
    spouseGuardianPhone: edit?.spouseGuardianPhone ?? "",
    blockId: edit?.blockId ?? blocks[0]?.id ?? "",
  });
  const [role, setRole] = useState<HostelSupportRole>(edit?.role ?? "CARETAKER");
  const [photoUrl, setPhotoUrl] = useState(edit?.photoUrl ?? "");
  const [scope, setScope] = useState<HostelCaretakerAssignmentScope>(edit?.assignment.scope ?? "BLOCK");
  const [floors, setFloors] = useState<number[]>(edit?.assignment.floors ?? []);
  const [roomIds, setRoomIds] = useState<string[]>(edit?.assignment.roomIds ?? []);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<CaretakerFormErrors>({});
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedBlock = blocks.find((b) => b.id === f.blockId);
  const blockRooms = rooms
    .filter((r) => r.blockId === f.blockId && r.active)
    .sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));

  const updateField = (key: CaretakerFormField, value: string) => {
    const next = { ...f, [key]: value };
    setF(next);
    if (errors[key]) {
      const nextErr = validateCaretakerForm(next, scope, floors, roomIds);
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
      name: true,
      mobile: true,
      aadharNumber: true,
      dateOfJoining: true,
      blockId: true,
      assignment: true,
      spouseGuardianPhone: true,
    });
    const nextErrors = validateCaretakerForm(f, scope, floors, roomIds);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      toast({ title: "Fix the highlighted fields before submitting.", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: (f.name ?? "").trim(),
        role,
        mobile: (f.mobile ?? "").trim(),
        aadharNumber: (f.aadharNumber ?? "").trim(),
        photoUrl: photoUrl || "",
        fatherName: (f.fatherName ?? "").trim(),
        dateOfJoining: (f.dateOfJoining ?? "").trim(),
        address: (f.address ?? "").trim(),
        spouseGuardianName: (f.spouseGuardianName ?? "").trim(),
        spouseGuardianPhone: (f.spouseGuardianPhone ?? "").trim(),
        blockId: f.blockId,
        assignment: { scope, floors, roomIds },
      };
      if (edit) await api(`/api/hostel/caretakers/${edit.id}`, "PATCH", payload);
      else await api("/api/hostel/caretakers", "POST", payload);
      toast({ title: edit ? "Caretaker / Ayah profile updated." : "Caretaker / Ayah registered and assigned." });
      onSaved();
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
        title="Capture Staff Photo"
        description="Position the staff member's face in the frame and click capture."
      />

      <div className="space-y-1 border-b pb-3">
        <p className="text-base font-semibold">{edit ? `Edit Caretaker / Ayah — ${edit.name}` : "Caretaker / Ayah Registration Form"}</p>
        <p className="text-xs text-muted-foreground">
          Fields marked with an asterisk (<span className="text-destructive">*</span>) are mandatory.
        </p>
      </div>

      {/* Photo Upload & Camera Capture */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 bg-muted/20 rounded-xl border">
        <div className="relative h-20 w-20 rounded-full bg-muted border-2 border-dashed border-border flex items-center justify-center overflow-hidden shrink-0 mx-auto sm:mx-0">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoUrl} alt="Staff preview" className="h-full w-full object-cover" />
          ) : (
            <Camera className="h-8 w-8 text-muted-foreground opacity-40" />
          )}
        </div>
        <div className="space-y-1.5 flex-1 text-center sm:text-left">
          <Label className="text-xs font-semibold text-foreground">Staff Profile Photo</Label>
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

      {/* 1. Identification Details */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 pb-1 border-b">
          <span className="text-xs font-bold text-foreground uppercase tracking-wider">1. Identification Details</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <Label htmlFor="ct-name" className="text-xs font-medium text-foreground">
              Full Name <span className="text-destructive">*</span>
            </Label>
            <Input
              id="ct-name"
              placeholder="Ramesh Kumar"
              value={f.name ?? ""}
              onBlur={() => { setTouched((p) => ({ ...p, name: true })); setErrors((p) => ({ ...p, name: validateCaretakerForm(f, scope, floors, roomIds).name })); }}
              onChange={(e) => updateField("name", e.target.value)}
              className={errors.name && touched.name ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.name && touched.name && <p className="text-[11px] text-destructive font-medium">{errors.name}</p>}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="ct-father" className="text-xs font-medium text-foreground">Father&rsquo;s Name</Label>
              <span className="text-[10px] text-muted-foreground">Optional</span>
            </div>
            <Input
              id="ct-father"
              placeholder="Suresh Kumar"
              value={f.fatherName ?? ""}
              onChange={(e) => updateField("fatherName", e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ct-mobile" className="text-xs font-medium text-foreground">
              Contact Phone Number <span className="text-destructive">*</span>
            </Label>
            <Input
              id="ct-mobile"
              type="tel"
              placeholder="10-digit mobile (for example 9876543210)"
              value={f.mobile ?? ""}
              onBlur={() => { setTouched((p) => ({ ...p, mobile: true })); setErrors((p) => ({ ...p, mobile: validateCaretakerForm(f, scope, floors, roomIds).mobile })); }}
              onChange={(e) => updateField("mobile", e.target.value.replace(/\D/g, "").slice(0, 10))}
              className={errors.mobile && touched.mobile ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.mobile && touched.mobile && <p className="text-[11px] text-destructive font-medium">{errors.mobile}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ct-aadhaar" className="text-xs font-medium text-foreground">
              Aadhaar Number <span className="text-destructive">*</span>
            </Label>
            <Input
              id="ct-aadhaar"
              inputMode="numeric"
              placeholder="12-digit Aadhaar number"
              value={f.aadharNumber ?? ""}
              onBlur={() => { setTouched((p) => ({ ...p, aadharNumber: true })); setErrors((p) => ({ ...p, aadharNumber: validateCaretakerForm(f, scope, floors, roomIds).aadharNumber })); }}
              onChange={(e) => updateField("aadharNumber", e.target.value.replace(/\D/g, "").slice(0, 12))}
              className={`font-mono tracking-wider ${errors.aadharNumber && touched.aadharNumber ? "border-destructive focus-visible:ring-destructive" : ""}`}
            />
            {errors.aadharNumber && touched.aadharNumber && <p className="text-[11px] text-destructive font-medium">{errors.aadharNumber}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ct-doj" className="text-xs font-medium text-foreground">
              Date of Joining <span className="text-destructive">*</span>
            </Label>
            <Input
              id="ct-doj"
              type="date"
              value={f.dateOfJoining ?? ""}
              onBlur={() => { setTouched((p) => ({ ...p, dateOfJoining: true })); setErrors((p) => ({ ...p, dateOfJoining: validateCaretakerForm(f, scope, floors, roomIds).dateOfJoining })); }}
              onChange={(e) => updateField("dateOfJoining", e.target.value)}
              className={errors.dateOfJoining && touched.dateOfJoining ? "border-destructive focus-visible:ring-destructive" : ""}
            />
            {errors.dateOfJoining && touched.dateOfJoining && <p className="text-[11px] text-destructive font-medium">{errors.dateOfJoining}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ct-role" className="text-xs font-medium text-foreground">
              Role <span className="text-destructive">*</span>
            </Label>
            <Select value={role} onValueChange={(v) => setRole(v as HostelSupportRole)}>
              <SelectTrigger id="ct-role" className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="CARETAKER">Caretaker</SelectItem>
                <SelectItem value="AYAH">Ayah</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* 2. Hostel & Room Assignment */}
      <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <span className="text-xs font-bold text-foreground uppercase tracking-wider">
              2. Hostel &amp; Room Assignment <span className="text-destructive">*</span>
            </span>
          </div>
          <span className="rounded-full border bg-background px-2.5 py-0.5 text-[10px] font-medium text-foreground">Required</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <Label htmlFor="ct-block" className="text-xs font-medium text-foreground">
              Assigned Hostel Block <span className="text-destructive">*</span>
            </Label>
            <Select
              value={f.blockId}
              onValueChange={(v) => {
                updateField("blockId", v);
                setFloors([]);
                setRoomIds([]);
                setErrors((p) => ({ ...p, assignment: undefined }));
              }}
            >
              <SelectTrigger id="ct-block" className="bg-background"><SelectValue placeholder="Select block" /></SelectTrigger>
              <SelectContent>
                {blocks.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.blockId && touched.blockId && <p className="text-[11px] text-destructive font-medium">{errors.blockId}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ct-scope" className="text-xs font-medium text-foreground">
              Assignment Scope <span className="text-destructive">*</span>
            </Label>
            <Select
              value={scope}
              onValueChange={(v) => {
                const nextScope = v as HostelCaretakerAssignmentScope;
                setScope(nextScope);
                setErrors((p) => ({ ...p, assignment: undefined }));
              }}
            >
              <SelectTrigger id="ct-scope" className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="BLOCK">Entire Hostel Block</SelectItem>
                <SelectItem value="FLOORS">Specific Floor(s)</SelectItem>
                <SelectItem value="ROOMS">Specific Room(s)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {scope === "FLOORS" && (
          <div className="flex flex-wrap gap-3 rounded-lg border bg-background p-3">
            {Array.from({ length: selectedBlock?.floors ?? 1 }, (_, fl) => (
              <label key={fl} className="flex items-center gap-2 text-sm cursor-pointer">
                <Checkbox
                  checked={floors.includes(fl)}
                  onCheckedChange={(c) => {
                    const next = c === true ? (floors.includes(fl) ? floors : [...floors, fl]) : floors.filter((x) => x !== fl);
                    setFloors(next);
                    if (next.length > 0) setErrors((p) => ({ ...p, assignment: undefined }));
                  }}
                />
                <span>{fl === 0 ? "Ground Floor" : `Floor ${fl}`}</span>
              </label>
            ))}
          </div>
        )}

        {scope === "ROOMS" && (
          <div className="max-h-52 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 rounded-lg border bg-background p-3">
            {blockRooms.map((r) => (
              <label key={r.id} className="flex items-center gap-2 text-xs cursor-pointer">
                <Checkbox
                  checked={roomIds.includes(r.id)}
                  onCheckedChange={(c) => {
                    const next = c === true ? (roomIds.includes(r.id) ? roomIds : [...roomIds, r.id]) : roomIds.filter((x) => x !== r.id);
                    setRoomIds(next);
                    if (next.length > 0) setErrors((p) => ({ ...p, assignment: undefined }));
                  }}
                />
                <span>{r.roomNo} ({r.floor === 0 ? "G" : `F${r.floor}`})</span>
              </label>
            ))}
            {!blockRooms.length && <p className="col-span-full text-xs text-muted-foreground">No rooms in this block yet.</p>}
          </div>
        )}
        {errors.assignment && touched.assignment && <p className="text-[11px] text-destructive font-medium">{errors.assignment}</p>}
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
          value={f.address ?? ""}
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
            <Label htmlFor="ct-sg-name" className="text-xs text-muted-foreground">Spouse / Guardian Name</Label>
            <Input
              id="ct-sg-name"
              placeholder="Name"
              value={f.spouseGuardianName ?? ""}
              onChange={(e) => updateField("spouseGuardianName", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ct-sg-phone" className="text-xs text-muted-foreground">Contact Phone (10 digits)</Label>
            <Input
              id="ct-sg-phone"
              type="tel"
              placeholder="10 digits"
              value={f.spouseGuardianPhone ?? ""}
              onBlur={() => { setTouched((p) => ({ ...p, spouseGuardianPhone: true })); setErrors((p) => ({ ...p, spouseGuardianPhone: validateCaretakerForm(f, scope, floors, roomIds).spouseGuardianPhone })); }}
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
          <span>{submitting ? "Saving..." : edit ? "Update Caretaker / Ayah" : "Save Caretaker / Ayah"}</span>
        </Button>
      </div>
    </form>
  );
}

export function CaretakersTab({ mode, blocks }: { mode: HostelMode; blocks: BlockSummary[] }) {
  const qc = useQueryClient();
  const canEdit = mode === "warden";
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [roleFilter, setRoleFilter] = useState<"ALL" | HostelSupportRole>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE" | "ON_LEAVE">("ALL");
  const [search, setSearch] = useState("");
  const [assignTarget, setAssignTarget] = useState<HostelCaretaker | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<HostelCaretaker | null>(null);
  const [detailTarget, setDetailTarget] = useState<HostelCaretaker | null>(null);

  const blockParam = blockFilter !== "ALL" ? blockFilter : "";
  const caretakersQ = useQuery({
    queryKey: ["hostel", "caretakers", blockParam],
    refetchOnMount: "always",
    queryFn: () => api<{ caretakers: HostelCaretaker[] }>(`/api/hostel/caretakers${blockParam ? `?blockId=${blockParam}` : ""}`),
  });
  const leavesQ = useQuery({
    queryKey: ["hostel", "caretaker-leaves", blockParam],
    refetchOnMount: "always",
    queryFn: () => api<{ leaves: HostelCaretakerLeave[] }>(`/api/hostel/caretakers/leaves${blockParam ? `?blockId=${blockParam}` : ""}`),
  });
  const roomsQ = useQuery({
    queryKey: ["hostel", "rooms", "all"],
    refetchOnMount: "always",
    queryFn: () => api<{ rooms: HostelRoom[] }>("/api/hostel/rooms"),
  });

  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const roomMap = new Map((roomsQ.data?.rooms ?? []).map((r) => [r.id, r]));
  const caretakers = caretakersQ.data?.caretakers ?? [];
  const leaves = leavesQ.data?.leaves ?? [];
  const activeLeaveFor = (id: string) => leaves.find((l) => l.caretakerId === id && l.status === "ACTIVE");
  const reload = () => {
    void qc.invalidateQueries({ queryKey: ["hostel"] });
  };

  const term = search.trim().toLowerCase();
  const filteredCaretakers = caretakers.filter((c) => {
    if (roleFilter !== "ALL" && c.role !== roleFilter) return false;
    const onLeave = Boolean(activeLeaveFor(c.id));
    if (statusFilter === "ACTIVE" && !c.active) return false;
    if (statusFilter === "INACTIVE" && c.active) return false;
    if (statusFilter === "ON_LEAVE" && !onLeave) return false;
    if (term) {
      const bName = blockMap.get(c.blockId)?.name ?? c.blockId;
      const hay = `${c.name} ${c.mobile} ${c.aadharNumber} ${bName}`.toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end gap-3 flex-1">
          <div className="space-y-1.5">
            <Label htmlFor="caretaker-filter-block" className="text-xs text-muted-foreground">Hostel Block</Label>
            <Select value={blockFilter} onValueChange={setBlockFilter}>
              <SelectTrigger id="caretaker-filter-block" className="w-full sm:w-52 bg-background">
                <SelectValue placeholder="All Blocks" />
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

          <div className="space-y-1.5">
            <Label htmlFor="caretaker-filter-role" className="text-xs text-muted-foreground">Role</Label>
            <Select value={roleFilter} onValueChange={(v) => setRoleFilter(v as "ALL" | HostelSupportRole)}>
              <SelectTrigger id="caretaker-filter-role" className="w-full sm:w-36 bg-background">
                <SelectValue placeholder="All Roles" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Roles</SelectItem>
                <SelectItem value="CARETAKER">Caretaker</SelectItem>
                <SelectItem value="AYAH">Ayah</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="caretaker-filter-status" className="text-xs text-muted-foreground">Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as "ALL" | "ACTIVE" | "INACTIVE" | "ON_LEAVE")}>
              <SelectTrigger id="caretaker-filter-status" className="w-full sm:w-36 bg-background">
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Status</SelectItem>
                <SelectItem value="ACTIVE">Active</SelectItem>
                <SelectItem value="INACTIVE">Inactive</SelectItem>
                <SelectItem value="ON_LEAVE">On Leave</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 flex-1 min-w-[200px] sm:max-w-xs">
            <Label htmlFor="caretaker-search" className="text-xs text-muted-foreground">Search Staff</Label>
            <Input
              id="caretaker-search"
              placeholder="Search name, mobile or Aadhar"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        {canEdit ? (
          blocks.length > 0 ? (
            <Button asChild>
              <Link href="/warden/caretakers/new">
                <Plus className="h-4 w-4 mr-1.5" />
                Add Caretaker / Ayah
              </Link>
            </Button>
          ) : (
            <Button disabled>
              <Plus className="h-4 w-4 mr-1.5" />
              Add Caretaker / Ayah
            </Button>
          )
        ) : (
          <Badge variant="outline" className="h-9 px-3">View Only (Managed by Wardens)</Badge>
        )}
      </div>

      {!blocks.length && <p className="text-sm text-muted-foreground">No hostel blocks assigned yet.</p>}

      {(caretakersQ.isError || leavesQ.isError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <span>{caretakersQ.error instanceof Error ? caretakersQ.error.message : leavesQ.error instanceof Error ? leavesQ.error.message : "Unable to load caretakers."}</span>
          <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
        </div>
      )}

      <div className="rounded-xl border bg-card">
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <p className="font-semibold text-sm">
            Caretakers &amp; Ayahs ({filteredCaretakers.length}{caretakers.length !== filteredCaretakers.length ? ` of ${caretakers.length}` : ""})
          </p>
        </div>

        {filteredCaretakers.length > 0 ? (
          <div className="divide-y divide-border">
            {filteredCaretakers.map((c) => {
              const blk = blockMap.get(c.blockId);
              const bName = blk ? `${blk.name} (${blk.gender === "BOYS" ? "Boys" : "Girls"})` : c.blockId;
              const onLeave = activeLeaveFor(c.id);
              return (
                <div key={c.id} className={`p-4 space-y-3 ${c.active ? "" : "opacity-70"}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <Avatar name={c.name} photoUrl={c.photoUrl} size="md" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold truncate">{c.name}</p>
                          <Badge variant="outline">{c.role === "CARETAKER" ? "Caretaker" : "Ayah"}</Badge>
                          <Badge variant={c.active ? "default" : "secondary"}>{c.active ? "Active" : "Inactive"}</Badge>
                          {onLeave && <Badge variant="destructive">On Leave</Badge>}
                        </div>
                        <p className="text-xs text-muted-foreground">Mobile: {c.mobile} · Aadhaar: {c.aadharNumber}</p>
                        <p className="text-xs text-muted-foreground">Assigned: {assignmentSummary(c, bName, roomMap)}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => setDetailTarget(c)}>Details</Button>
                      {canEdit && (
                        <>
                          <Button size="sm" variant="outline" asChild>
                            <Link href={`/warden/caretakers/new?id=${c.id}`}>Edit Profile</Link>
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setAssignTarget(c)}>Assign Rooms</Button>
                          {c.active && <Button size="sm" variant="outline" onClick={() => setLeaveTarget(c)}>Record Leave</Button>}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await api(`/api/hostel/caretakers/${c.id}`, "PATCH", { active: !c.active });
                                toast({ title: c.active ? "Marked inactive." : "Marked active." });
                                reload();
                              } catch (e) { fail(e); }
                            }}
                          >
                            {c.active ? "Deactivate" : "Activate"}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {onLeave && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-amber-900">
                          Leave: {onLeave.fromDate} to {onLeave.toDate} · Replacement: {onLeave.replacementName}
                        </span>
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={async () => {
                              try {
                                await api(`/api/hostel/caretakers/leaves/${onLeave.id}`, "PATCH");
                                toast({ title: "Leave marked as ended." });
                                reload();
                              } catch (e) { fail(e); }
                            }}
                          >
                            End Leave
                          </Button>
                        )}
                      </div>
                      <p className="text-amber-800">Reason: {onLeave.reason}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : !caretakersQ.isError && blocks.length > 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            {caretakersQ.isLoading
              ? "Loading caretakers & ayahs..."
              : caretakers.length === 0
                ? "No caretakers or ayahs added yet."
                : "No caretakers or ayahs match the current filters."}
          </p>
        ) : null}
      </div>

      {leaves.length > 0 && (
        <div className="rounded-xl border bg-card p-4 space-y-2">
          <p className="font-semibold text-sm">Leave &amp; Replacement Log</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left">
                  <th className="p-2">Staff</th>
                  <th className="p-2">Block</th>
                  <th className="p-2">Dates</th>
                  <th className="p-2">Replacement</th>
                  <th className="p-2">Reason</th>
                  <th className="p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="p-2 font-medium">{l.caretakerName} ({l.caretakerRole === "CARETAKER" ? "Caretaker" : "Ayah"})</td>
                    <td className="p-2">{blockMap.get(l.blockId)?.name ?? l.blockId}</td>
                    <td className="p-2 whitespace-nowrap">{l.fromDate} → {l.toDate}</td>
                    <td className="p-2">{l.replacementName}</td>
                    <td className="p-2">{l.reason}</td>
                    <td className="p-2"><Badge variant={l.status === "ACTIVE" ? "destructive" : "secondary"}>{l.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Dialog open={!!detailTarget} onOpenChange={(o) => !o && setDetailTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detailTarget?.name ?? "Staff Details"}</DialogTitle>
            <DialogDescription>Caretaker / Ayah profile and room assignment.</DialogDescription>
          </DialogHeader>
          {detailTarget && (
            <div className="space-y-4 text-sm">
              <div className="flex items-center gap-3 pb-3 border-b">
                <Avatar name={detailTarget.name} photoUrl={detailTarget.photoUrl} size="lg" />
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-base">{detailTarget.name}</p>
                    <Badge variant="outline">{detailTarget.role === "CARETAKER" ? "Caretaker" : "Ayah"}</Badge>
                    <Badge variant={detailTarget.active ? "default" : "secondary"}>{detailTarget.active ? "Active" : "Inactive"}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">Mobile: {detailTarget.mobile}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div><p className="text-muted-foreground">Father&rsquo;s Name</p><p className="font-medium">{detailTarget.fatherName || "—"}</p></div>
                <div><p className="text-muted-foreground">Aadhaar Number</p><p className="font-medium font-mono">{detailTarget.aadharNumber || "—"}</p></div>
                <div><p className="text-muted-foreground">Date of Joining</p><p className="font-medium">{detailTarget.dateOfJoining ? detailTarget.dateOfJoining.split("-").reverse().join("/") : "—"}</p></div>
                <div><p className="text-muted-foreground">Assigned Scope</p><p className="font-medium">{assignmentSummary(detailTarget, blockMap.get(detailTarget.blockId)?.name ?? detailTarget.blockId, roomMap)}</p></div>
                <div className="sm:col-span-2"><p className="text-muted-foreground">Address</p><p className="font-medium whitespace-pre-wrap">{detailTarget.address || "—"}</p></div>
                <div><p className="text-muted-foreground">Spouse / Guardian Name</p><p className="font-medium">{detailTarget.spouseGuardianName || "—"}</p></div>
                <div><p className="text-muted-foreground">Spouse / Guardian Mobile</p><p className="font-medium">{detailTarget.spouseGuardianPhone || "—"}</p></div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {assignTarget && (
        <CaretakerAssignDialog
          caretaker={assignTarget}
          block={blockMap.get(assignTarget.blockId)}
          rooms={(roomsQ.data?.rooms ?? []).filter((r) => r.blockId === assignTarget.blockId && r.active)}
          onClose={() => setAssignTarget(null)}
          onSaved={() => { setAssignTarget(null); reload(); }}
        />
      )}

      {leaveTarget && (
        <CaretakerLeaveDialog
          caretaker={leaveTarget}
          candidates={caretakers.filter((x) => x.active && x.id !== leaveTarget.id && x.blockId === leaveTarget.blockId)}
          onClose={() => setLeaveTarget(null)}
          onSaved={() => { setLeaveTarget(null); reload(); }}
        />
      )}
    </div>
  );
}

function CaretakerAssignDialog({
  caretaker, block, rooms, onClose, onSaved,
}: {
  caretaker: HostelCaretaker;
  block?: BlockSummary;
  rooms: HostelRoom[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [scope, setScope] = useState<HostelCaretakerAssignmentScope>(caretaker.assignment.scope);
  const [floors, setFloors] = useState<number[]>(caretaker.assignment.floors);
  const [roomIds, setRoomIds] = useState<string[]>(caretaker.assignment.roomIds);
  const [busy, setBusy] = useState(false);
  const sortedRooms = [...rooms].sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));

  async function save() {
    setBusy(true);
    try {
      await api(`/api/hostel/caretakers/${caretaker.id}`, "PATCH", {
        blockId: caretaker.blockId,
        assignment: { scope, floors, roomIds },
      });
      toast({ title: "Room assignment updated." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg">
        <DialogHeader><DialogTitle>Assign Rooms — {caretaker.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">Assignment Scope ({block?.name})</Label>
            <Select value={scope} onValueChange={(v) => setScope(v as HostelCaretakerAssignmentScope)}>
              <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="BLOCK">Entire Hostel Block</SelectItem>
                <SelectItem value="FLOORS">Specific Floor(s)</SelectItem>
                <SelectItem value="ROOMS">Specific Room(s)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {scope === "FLOORS" && (
            <div className="flex flex-wrap gap-3 rounded-lg border p-3">
              {Array.from({ length: block?.floors ?? 1 }, (_, f) => (
                <label key={f} className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox
                    checked={floors.includes(f)}
                    onCheckedChange={(c) => setFloors(c === true ? (floors.includes(f) ? floors : [...floors, f]) : floors.filter((x) => x !== f))}
                  />
                  <span>{f === 0 ? "Ground Floor" : `Floor ${f}`}</span>
                </label>
              ))}
            </div>
          )}

          {scope === "ROOMS" && (
            <div className="max-h-56 overflow-y-auto grid grid-cols-3 gap-2 rounded-lg border p-3">
              {sortedRooms.map((r) => (
                <label key={r.id} className="flex items-center gap-2 text-xs cursor-pointer">
                  <Checkbox
                    checked={roomIds.includes(r.id)}
                    onCheckedChange={(c) => setRoomIds(c === true ? (roomIds.includes(r.id) ? roomIds : [...roomIds, r.id]) : roomIds.filter((x) => x !== r.id))}
                  />
                  <span>{r.roomNo} (F{r.floor})</span>
                </label>
              ))}
              {!sortedRooms.length && <p className="col-span-3 text-xs text-muted-foreground">No rooms in this block yet.</p>}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={save} disabled={busy}>{busy ? "Saving..." : "Save Assignment"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CaretakerLeaveDialog({
  caretaker, candidates, onClose, onSaved,
}: {
  caretaker: HostelCaretaker;
  candidates: HostelCaretaker[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [replacementId, setReplacementId] = useState(candidates[0]?.id ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await api("/api/hostel/caretakers/leaves", "POST", {
        caretakerId: caretaker.id,
        replacementId,
        fromDate,
        toDate,
        reason,
      });
      toast({ title: "Leave and replacement recorded." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-md">
        <DialogHeader><DialogTitle>Record Leave — {caretaker.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">From Date *</Label>
              <Input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">To Date *</Label>
              <Input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Replacement Caretaker / Ayah *</Label>
            {candidates.length > 0 ? (
              <Select value={replacementId} onValueChange={setReplacementId}>
                <SelectTrigger className="bg-background"><SelectValue placeholder="Select replacement" /></SelectTrigger>
                <SelectContent>
                  {candidates.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} ({c.role === "CARETAKER" ? "Caretaker" : "Ayah"})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-xs text-muted-foreground rounded-md border px-3 py-2">No other active staff in this block</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Reason for Leave &amp; Replacement *</Label>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. On medical leave; assigned replacement for Block A." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy || !replacementId}>{busy ? "Saving..." : "Record Leave"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
