"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Building2,
  Clock,
  Download,
  Loader2,
  Plus,
  Trash2,
  Trophy,
  Upload,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import type {
  SpecialDepartment,
  SpecialFacultyMember,
  SportsCoachAssignment,
  SportsGame,
} from "@/types";

interface CoachAttendanceRow {
  facultyId: string;
  userUid: string;
  name: string;
  email: string;
  mobileNo?: string;
  departmentName: string;
  designation?: string;
  status: string;
  attendanceStatus: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  isWithinGeofence: boolean | null;
  checkOutWithinGeofence: boolean | null;
  checkOutType: string | null;
}

type TabKey = "departments" | "faculty" | "games" | "attendance";

function todayIst(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function parseCsvLines(text: string): Record<string, string>[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const splitRow = (line: string) =>
    line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
  const headers = splitRow(lines[0]).map((h) => h.toLowerCase());
  return lines.slice(1).map((line) => {
    const cols = splitRow(line);
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? "";
    });
    return rec;
  });
}

function normalizeImportObject(raw: Record<string, string>) {
  const get = (...keys: string[]) => {
    for (const k of keys) {
      const hit = Object.entries(raw).find(([col]) => col.toLowerCase().trim() === k);
      if (hit?.[1]) return hit[1].trim();
    }
    return "";
  };
  return {
    name: get("name", "full name"),
    email: get("email", "login email"),
    password: get("password"),
    department: get("department", "department code", "special department"),
    employeeId: get("employee id", "employeeid", "emp id"),
    mobileNo: get("mobile", "mobile no", "mobileno", "phone"),
    designation: get("designation"),
  };
}

export default function CollegeSpecialFacultyPage() {
  const [tab, setTab] = useState<TabKey>("departments");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [departments, setDepartments] = useState<SpecialDepartment[]>([]);
  const [members, setMembers] = useState<SpecialFacultyMember[]>([]);
  const [games, setGames] = useState<SportsGame[]>([]);
  const [assignments, setAssignments] = useState<SportsCoachAssignment[]>([]);
  const [attDate, setAttDate] = useState<string>(todayIst);
  const [attendanceRows, setAttendanceRows] = useState<CoachAttendanceRow[]>([]);

  // Department dialog
  const [deptDialogOpen, setDeptDialogOpen] = useState(false);
  const [deptForm, setDeptForm] = useState({ name: "", code: "", description: "" });
  const [savingDept, setSavingDept] = useState(false);

  // Add special faculty dialog
  const [memberDialogOpen, setMemberDialogOpen] = useState(false);
  const [memberForm, setMemberForm] = useState({
    name: "",
    email: "",
    password: "",
    departmentId: "",
    employeeId: "",
    mobileNo: "",
    designation: "Coach",
  });
  const [savingMember, setSavingMember] = useState(false);
  const [deptFilter, setDeptFilter] = useState("ALL");

  // Import state
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<{
    createdCount: number;
    failed: { row: number; email: string; error: string }[];
  } | null>(null);

  // Coach assignment per game
  const [selectedCoachByGame, setSelectedCoachByGame] = useState<Record<string, string>>({});
  const [assigningGameId, setAssigningGameId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [dRes, mRes, gRes] = await Promise.all([
        fetch("/api/college/special-faculty/departments"),
        fetch("/api/college/special-faculty/members"),
        fetch("/api/college/special-faculty/games"),
      ]);
      const [dJson, mJson, gJson] = await Promise.all([dRes.json(), mRes.json(), gRes.json()]);
      if (!dRes.ok) throw new Error(dJson.error || "Failed to load special departments.");
      if (!mRes.ok) throw new Error(mJson.error || "Failed to load special faculty.");
      if (!gRes.ok) throw new Error(gJson.error || "Failed to load location games.");
      setDepartments(dJson.departments ?? []);
      setMembers(mJson.members ?? []);
      setGames(gJson.games ?? []);
      setAssignments(gJson.assignments ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load data.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAttendance = useCallback(async (date: string) => {
    try {
      const res = await fetch(`/api/college/special-faculty/attendance?date=${encodeURIComponent(date)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load coach attendance.");
      setAttendanceRows(json.rows ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load attendance.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab === "attendance") {
      void loadAttendance(attDate);
    }
  }, [tab, attDate, loadAttendance]);

  const handleCreateDept = async () => {
    setSavingDept(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/college/special-faculty/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(deptForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create department.");
      setDeptDialogOpen(false);
      setDeptForm({ name: "", code: "", description: "" });
      setSuccess(`Created special department "${json.department.name}".`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create department.");
    } finally {
      setSavingDept(false);
    }
  };

  const handleToggleDept = async (dept: SpecialDepartment) => {
    setError("");
    try {
      const res = await fetch(`/api/college/special-faculty/departments/${dept.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !dept.isActive }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update department.");
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    }
  };

  const handleCreateMember = async () => {
    setSavingMember(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/college/special-faculty/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(memberForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to add special faculty.");
      setMemberDialogOpen(false);
      setMemberForm({
        name: "",
        email: "",
        password: "",
        departmentId: "",
        employeeId: "",
        mobileNo: "",
        designation: "Coach",
      });
      setSuccess(`Added ${json.member.name} (${json.member.email}).`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create member.");
    } finally {
      setSavingMember(false);
    }
  };

  const handleToggleMemberStatus = async (m: SpecialFacultyMember) => {
    setError("");
    try {
      const nextStatus = m.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
      const res = await fetch(`/api/college/special-faculty/members/${m.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update status.");
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update member status.");
    }
  };

  const handleDeleteMember = async (m: SpecialFacultyMember) => {
    if (!window.confirm(`Remove ${m.name} from Special Faculty and deactivate their login?`)) return;
    setError("");
    try {
      const res = await fetch(`/api/college/special-faculty/members/${m.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to delete member.");
      setSuccess(`Removed ${m.name}.`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    }
  };

  const handleDownloadTemplate = () => {
    const csv = [
      "Name,Email,Password,Department,Employee ID,Mobile No,Designation",
      `Ravi Kumar,ravi.coach@example.com,Coach@1234,${departments[0]?.name || "Sports"},SP001,9876543210,Coach`,
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "special_faculty_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setError("");
    setSuccess("");
    setImportSummary(null);
    try {
      let rows: Record<string, string>[] = [];
      if (file.name.toLowerCase().endsWith(".xlsx")) {
        const ExcelJS = await import("exceljs");
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(await file.arrayBuffer());
        const ws = wb.worksheets[0];
        if (!ws) throw new Error("Workbook has no sheets.");
        const headers: string[] = [];
        ws.eachRow((row, rowNumber) => {
          const vals = (row.values as unknown[]).slice(1).map((v) => String(v ?? "").trim());
          if (rowNumber === 1) {
            vals.forEach((h) => headers.push(h.toLowerCase()));
          } else if (vals.some(Boolean)) {
            const obj: Record<string, string> = {};
            headers.forEach((h, i) => {
              obj[h] = vals[i] ?? "";
            });
            rows.push(obj);
          }
        });
      } else {
        rows = parseCsvLines(await file.text());
      }

      const records = rows.map(normalizeImportObject);
      if (records.length === 0) throw new Error("No rows found in uploaded file.");

      const res = await fetch("/api/college/special-faculty/members/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Import failed.");
      setImportSummary({ createdCount: json.createdCount ?? 0, failed: json.failed ?? [] });
      setSuccess(`Imported ${json.createdCount ?? 0} special faculty account(s).`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to import file.");
    } finally {
      setImporting(false);
    }
  };

  const handleAssignCoach = async (gameId: string) => {
    const facultyId = selectedCoachByGame[gameId];
    if (!facultyId) return;
    setAssigningGameId(gameId);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/college/special-faculty/games/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId, facultyId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to assign coach.");
      setSelectedCoachByGame((prev) => ({ ...prev, [gameId]: "" }));
      setSuccess(`Assigned ${json.assignment.facultyName} to ${json.assignment.gameName}.`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Assignment failed.");
    } finally {
      setAssigningGameId(null);
    }
  };

  const handleUnassignCoach = async (a: SportsCoachAssignment) => {
    setError("");
    try {
      const res = await fetch("/api/college/special-faculty/games/assign", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: a.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to remove coach.");
      setSuccess(`Removed ${a.facultyName} from ${a.gameName}.`);
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Removal failed.");
    }
  };

  const activeDepts = departments.filter((d) => d.isActive);
  const activeMembers = members.filter((m) => m.status === "ACTIVE");
  const filteredMembers =
    deptFilter === "ALL" ? members : members.filter((m) => m.departmentId === deptFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Special Faculty & Sports</h1>
          <p className="text-sm text-slate-600">
            Create non-academic departments (Sports, Psychology, etc.), onboard faculty & coaches, assign them to Location games, and monitor check-in/out.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setDeptDialogOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> New Department
          </Button>
          <Button onClick={() => setMemberDialogOpen(true)} disabled={activeDepts.length === 0}>
            <UserPlus className="mr-1.5 h-4 w-4" /> Add Special Faculty
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {success}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {(
          [
            { key: "departments", label: `Departments (${departments.length})`, icon: Building2 },
            { key: "faculty", label: `Special Faculty (${members.length})`, icon: Users },
            { key: "games", label: `Games & Coaches (${games.length})`, icon: Trophy },
            { key: "attendance", label: "Coach Check-In / Out", icon: Clock },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <Button
              key={item.key}
              variant={active ? "default" : "ghost"}
              size="sm"
              onClick={() => setTab(item.key)}
            >
              <Icon className="mr-1.5 h-4 w-4" />
              {item.label}
            </Button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Loading...
        </div>
      ) : null}

      {!loading && tab === "departments" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {departments.length === 0 ? (
            <Card className="sm:col-span-2 lg:col-span-3">
              <CardContent className="py-10 text-center text-sm text-slate-500">
                No special departments yet. Click <strong>New Department</strong> to create Sports, Psychology, etc.
              </CardContent>
            </Card>
          ) : (
            departments.map((d) => (
              <Card key={d.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">{d.name}</CardTitle>
                      <CardDescription>Code: {d.code}</CardDescription>
                    </div>
                    <Badge variant={d.isActive ? "default" : "secondary"}>
                      {d.isActive ? "Active" : "Inactive"}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {d.description && <p className="text-xs text-slate-600">{d.description}</p>}
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      {members.filter((m) => m.departmentId === d.id).length} member(s)
                    </span>
                    <Button variant="outline" size="sm" onClick={() => void handleToggleDept(d)}>
                      {d.isActive ? "Deactivate" : "Activate"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {!loading && tab === "faculty" && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-base">Bulk Import Special Faculty</CardTitle>
                  <CardDescription>
                    Upload CSV or Excel (.xlsx) with Name, Email, Password, Department, Employee ID, Mobile No, Designation.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={handleDownloadTemplate}>
                    <Download className="mr-1.5 h-4 w-4" /> Template CSV
                  </Button>
                  <label className="inline-flex cursor-pointer items-center rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800">
                    {importing ? (
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    ) : (
                      <Upload className="mr-1.5 h-4 w-4" />
                    )}
                    {importing ? "Importing..." : "Upload CSV / XLSX"}
                    <input
                      type="file"
                      accept=".csv,.xlsx"
                      className="hidden"
                      disabled={importing}
                      onChange={(e) => void handleImportFile(e.target.files?.[0])}
                    />
                  </label>
                </div>
              </div>
            </CardHeader>
            {importSummary && (
              <CardContent className="pt-0 text-xs">
                <p className="font-medium text-slate-700">
                  Created: {importSummary.createdCount}, Failed: {importSummary.failed.length}
                </p>
                {importSummary.failed.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-red-600">
                    {importSummary.failed.map((f, idx) => (
                      <li key={idx}>
                        Row {f.row} ({f.email}): {f.error}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle className="text-base">Special Faculty Directory</CardTitle>
                <Select value={deptFilter} onValueChange={setDeptFilter}>
                  <SelectTrigger className="w-56">
                    <SelectValue placeholder="Filter by department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Special Departments</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {filteredMembers.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">No special faculty members found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 pr-3">Name</th>
                        <th className="py-2 pr-3">Department</th>
                        <th className="py-2 pr-3">Email</th>
                        <th className="py-2 pr-3">Mobile</th>
                        <th className="py-2 pr-3">Designation</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMembers.map((m) => (
                        <tr key={m.id} className="border-b border-slate-100">
                          <td className="py-2.5 pr-3 font-medium text-slate-900">
                            {m.name}
                            {m.employeeId ? (
                              <span className="ml-1.5 text-xs text-slate-500">({m.employeeId})</span>
                            ) : null}
                          </td>
                          <td className="py-2.5 pr-3">{m.departmentName}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{m.email}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{m.mobileNo || "-"}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{m.designation || "Coach"}</td>
                          <td className="py-2.5 pr-3">
                            <Badge variant={m.status === "ACTIVE" ? "default" : "secondary"}>{m.status}</Badge>
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleToggleMemberStatus(m)}
                              >
                                {m.status === "ACTIVE" ? "Deactivate" : "Activate"}
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-red-600 hover:text-red-700"
                                onClick={() => void handleDeleteMember(m)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {!loading && tab === "games" && (
        <div className="grid gap-4 lg:grid-cols-2">
          {games.length === 0 ? (
            <Card className="lg:col-span-2">
              <CardContent className="py-10 text-center text-sm text-slate-500">
                No games have been assigned to your college by Location Administration yet.
              </CardContent>
            </Card>
          ) : (
            games.map((g) => {
              const gameAssigns = assignments.filter((a) => a.gameId === g.id);
              const assignedIds = new Set(gameAssigns.map((a) => a.facultyId));
              const available = activeMembers.filter((m) => !assignedIds.has(m.id));
              return (
                <Card key={g.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{g.name}</CardTitle>
                        <CardDescription>
                          {g.code ? `Code: ${g.code} · ` : ""}Participating colleges:{" "}
                          {g.collegeIds.map((cid) => g.collegeNames?.[cid] || cid).join(", ")}
                        </CardDescription>
                      </div>
                      <Badge variant={g.isActive ? "default" : "secondary"}>
                        {g.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {g.description && <p className="text-xs text-slate-600">{g.description}</p>}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Assigned Coaches ({gameAssigns.length})
                      </p>
                      {gameAssigns.length === 0 ? (
                        <p className="text-xs text-slate-500">No coaches assigned from your college yet.</p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {gameAssigns.map((a) => (
                            <span
                              key={a.id}
                              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-800"
                            >
                              <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                              {a.facultyName} ({a.departmentName})
                              <button
                                type="button"
                                className="ml-1 text-slate-400 hover:text-red-600"
                                title="Remove coach"
                                onClick={() => void handleUnassignCoach(a)}
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {g.isActive && (
                      <div className="flex gap-2 pt-2">
                        <Select
                          value={selectedCoachByGame[g.id] ?? ""}
                          onValueChange={(val) => setSelectedCoachByGame((p) => ({ ...p, [g.id]: val }))}
                        >
                          <SelectTrigger className="flex-1">
                            <SelectValue
                              placeholder={
                                available.length > 0 ? "Select special faculty coach..." : "All active members assigned"
                              }
                            />
                          </SelectTrigger>
                          <SelectContent>
                            {available.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.name} ({m.departmentName})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          size="sm"
                          disabled={!selectedCoachByGame[g.id] || assigningGameId === g.id}
                          onClick={() => void handleAssignCoach(g.id)}
                        >
                          {assigningGameId === g.id ? "Assigning..." : "Assign Coach"}
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {!loading && tab === "attendance" && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">Special Faculty Check-In / Check-Out</CardTitle>
                <CardDescription>Daily self-attendance status synced with college geofence/face settings.</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Label htmlFor="att-date" className="text-xs text-slate-500">
                  Date
                </Label>
                <Input
                  id="att-date"
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="w-44"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {attendanceRows.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No special faculty members found.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-3">Coach / Faculty</th>
                      <th className="py-2 pr-3">Department</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Check-In</th>
                      <th className="py-2 pr-3">Check-Out</th>
                      <th className="py-2">Geofence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attendanceRows.map((r) => (
                      <tr key={r.facultyId} className="border-b border-slate-100">
                        <td className="py-2.5 pr-3 font-medium">{r.name}</td>
                        <td className="py-2.5 pr-3">{r.departmentName}</td>
                        <td className="py-2.5 pr-3">
                          <Badge
                            variant={
                              r.attendanceStatus === "PRESENT" || r.attendanceStatus === "CHECKED_IN"
                                ? "default"
                                : "secondary"
                            }
                          >
                            {r.attendanceStatus}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">{r.checkInTime || "-"}</td>
                        <td className="py-2.5 pr-3 text-slate-600">{r.checkOutTime || "-"}</td>
                        <td className="py-2.5 text-xs text-slate-600">
                          {r.isWithinGeofence === true
                            ? "Inside Campus"
                            : r.isWithinGeofence === false
                              ? "Outside Campus"
                              : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={deptDialogOpen} onOpenChange={setDeptDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Special Department</DialogTitle>
            <DialogDescription>
              Non-academic department such as Sports, Psychology, Yoga, NSS, etc.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Department Name</Label>
              <Input
                placeholder="e.g. Sports"
                value={deptForm.name}
                onChange={(e) => setDeptForm((p) => ({ ...p, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Short Code</Label>
              <Input
                placeholder="e.g. SPORTS"
                value={deptForm.code}
                onChange={(e) => setDeptForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Description (optional)</Label>
              <Input
                placeholder="Brief note"
                value={deptForm.description}
                onChange={(e) => setDeptForm((p) => ({ ...p, description: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeptDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={savingDept} onClick={() => void handleCreateDept()}>
              {savingDept ? "Creating..." : "Create Department"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={memberDialogOpen} onOpenChange={setMemberDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Special Faculty</DialogTitle>
            <DialogDescription>
              Creates a login account for the coach / special faculty member.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label>Full Name</Label>
              <Input
                value={memberForm.name}
                onChange={(e) => setMemberForm((p) => ({ ...p, name: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Special Department</Label>
              <Select
                value={memberForm.departmentId}
                onValueChange={(v) => setMemberForm((p) => ({ ...p, departmentId: v }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select department" />
                </SelectTrigger>
                <SelectContent>
                  {activeDepts.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Designation</Label>
              <Input
                value={memberForm.designation}
                onChange={(e) => setMemberForm((p) => ({ ...p, designation: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Login Email</Label>
              <Input
                type="email"
                value={memberForm.email}
                onChange={(e) => setMemberForm((p) => ({ ...p, email: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Password (min 8 chars)</Label>
              <Input
                type="password"
                value={memberForm.password}
                onChange={(e) => setMemberForm((p) => ({ ...p, password: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Employee ID (optional)</Label>
              <Input
                value={memberForm.employeeId}
                onChange={(e) => setMemberForm((p) => ({ ...p, employeeId: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label>Mobile No (optional)</Label>
              <Input
                value={memberForm.mobileNo}
                onChange={(e) => setMemberForm((p) => ({ ...p, mobileNo: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMemberDialogOpen(false)}>
              Cancel
            </Button>
            <Button disabled={savingMember} onClick={() => void handleCreateMember()}>
              {savingMember ? "Creating..." : "Create Account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

