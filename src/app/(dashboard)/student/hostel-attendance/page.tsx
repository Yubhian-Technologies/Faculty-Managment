"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { CheckCircle2, Fingerprint, Loader2, MapPin, Smartphone, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { CampusBoundaryMap } from "@/components/attendance/CampusBoundaryMap";
import { checkCampusGeofence, type CampusLocation } from "@/lib/attendance/geofence";
import { HOSTEL_ATTENDANCE_ENABLED } from "@/lib/hostel/rules";
import { api } from "@/lib/theatre/client";
import { toast } from "@/hooks/useToast";
import type { HostelAttendanceRecord } from "@/types/hostel";

type ViewResp =
  | { allotted: false }
  | {
      allotted: true;
      today: string;
      block: { id: string; name: string; code: string; geofence: CampusLocation | null } | null;
      room: { id: string; roomNo: string; floor: number; ac: boolean } | null;
      allotment: { blockId: string; roomId: string; bedNo: number };
      todayRecord: HostelAttendanceRecord | null;
      history: HostelAttendanceRecord[];
      passkeys: { id: string; label: string; createdAt: string | null; lastUsedAt: string | null }[];
    };

function deviceHints() {
  return {
    touchPoints: typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints ?? 0,
    screenShort: typeof screen === "undefined" ? 0 : Math.min(screen.width || 0, screen.height || 0),
  };
}

function guessPhoneLabel(): string {
  if (typeof navigator === "undefined") return "My phone";
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/Android/i.test(ua)) return "Android phone";
  return "My phone";
}

function webauthnError(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError") return "Phone verification was cancelled or timed out. Try again.";
  if (name === "InvalidStateError") return "This phone is already registered.";
  if (name === "NotSupportedError" || name === "SecurityError") {
    return "Open Vishnu People in Chrome or Safari on your phone to use fingerprint or phone lock.";
  }
  return err instanceof Error ? err.message : "Unable to verify phone lock.";
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });
}

export default function StudentHostelAttendancePage() {
  if (!HOSTEL_ATTENDANCE_ENABLED) {
    return (
      <div className="space-y-4">
        <PageHeader title="Hostel Attendance" description="Mark your daily presence at the hostel." />
        <Card><CardContent className="p-5 text-sm text-muted-foreground">Hostel attendance is currently on hold.</CardContent></Card>
      </div>
    );
  }
  return <ActiveStudentHostelAttendancePage />;
}

function ActiveStudentHostelAttendancePage() {
  const q = useQuery({
    queryKey: ["student", "hostel-attendance"],
    queryFn: () => api<ViewResp>("/api/college/student/me/hostel-attendance"),
  });

  const [coords, setCoords] = useState<{ latitude: number; longitude: number; accuracy: number } | null>(null);
  const [locError, setLocError] = useState(() =>
    typeof navigator !== "undefined" && !navigator.geolocation ? "Location is not supported on this browser." : "",
  );
  const [phoneLabel, setPhoneLabel] = useState(guessPhoneLabel);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!q.data?.allotted || q.data.todayRecord || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setLocError("");
        setCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy });
      },
      (err) => {
        setLocError(err.code === err.PERMISSION_DENIED ? "Allow location access to mark hostel attendance." : "Waiting for GPS signal...");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [q.data]);

  async function registerPhone() {
    setBusy(true);
    try {
      const hints = deviceHints();
      const { options } = await api<{ options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>(
        "/api/college/student/me/hostel-attendance/passkey/register",
        "POST",
        { action: "options", ...hints },
      );
      const response = await startRegistration({ optionsJSON: options });
      await api("/api/college/student/me/hostel-attendance/passkey/register", "POST", {
        action: "verify",
        response,
        label: phoneLabel,
      });
      toast({ title: "Phone registered for hostel attendance." });
      q.refetch();
    } catch (err) {
      toast({ title: webauthnError(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  async function markAttendance() {
    if (!coords) {
      toast({ title: "Waiting for your current location.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const hints = deviceHints();
      const { options } = await api<{ options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>(
        "/api/college/student/me/hostel-attendance/passkey/options",
        "POST",
        hints,
      );
      const passkeyResponse = await startAuthentication({ optionsJSON: options });
      await api("/api/college/student/me/hostel-attendance", "POST", {
        latitude: coords.latitude,
        longitude: coords.longitude,
        passkeyResponse,
        ...hints,
      });
      toast({ title: "Hostel attendance marked In." });
      q.refetch();
    } catch (err) {
      toast({ title: webauthnError(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  if (q.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Hostel Attendance" description="Mark your daily presence at the hostel." />
        <p className="text-sm text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (!q.data?.allotted) {
    return (
      <div className="space-y-4">
        <PageHeader title="Hostel Attendance" description="Mark your daily presence at the hostel." />
        <Card><CardContent className="p-5 text-sm text-muted-foreground">You do not have an active hostel room allotment.</CardContent></Card>
      </div>
    );
  }

  const { today, block, room, allotment, todayRecord, history, passkeys } = q.data;
  const geofence = block?.geofence ?? null;
  const geoCheck = geofence && coords ? checkCampusGeofence(coords.latitude, coords.longitude, geofence) : null;
  const hasPasskey = passkeys.length > 0;

  return (
    <div className="max-w-3xl space-y-5">
      <PageHeader
        title="Hostel Attendance"
        description={
          [block?.name, room ? `Room ${room.roomNo}` : null, `Bed ${allotment.bedNo}`].filter(Boolean).join(" · ")
        }
      />

      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold">Today ({today})</p>
              <p className="text-xs text-muted-foreground">Verify your location inside the hostel boundary and unlock with your phone.</p>
            </div>
            {todayRecord ? (
              <Badge className={todayRecord.status === "IN" ? "bg-emerald-600 text-white hover:bg-emerald-600" : ""} variant={todayRecord.status === "OUT" ? "destructive" : "default"}>
                {todayRecord.status === "IN" ? "Marked In" : "Marked Out"} · {formatTime(todayRecord.markedAtMs)}
              </Badge>
            ) : (
              <Badge variant="secondary">Not Marked Yet</Badge>
            )}
          </div>

          {!todayRecord && (
            <>
              {!hasPasskey ? (
                <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
                  <div className="flex items-center gap-2 font-medium text-sm">
                    <Smartphone className="h-4 w-4 text-primary" />
                    Step 1: Register This Phone (One Time)
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Register the phone you carry every day so your fingerprint, face unlock, or phone PIN can verify your attendance.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Input className="max-w-xs" value={phoneLabel} onChange={(e) => setPhoneLabel(e.target.value)} placeholder="Phone label" />
                    <Button size="sm" onClick={registerPhone} disabled={busy}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <Fingerprint className="h-4 w-4 mr-1.5" />}
                      Register This Phone
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs">
                  <span className="flex items-center gap-1.5">
                    <Fingerprint className="h-4 w-4 text-emerald-600" />
                    Registered phone: <strong>{passkeys[0].label}</strong>
                  </span>
                  <span className="text-muted-foreground">Ask your Warden to reset if you change phones</span>
                </div>
              )}

              {!geofence ? (
                <p className="text-xs text-amber-700 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  Your hostel block&apos;s location boundary has not been configured yet. Ask Administration to set it up, or ask your Warden to mark attendance.
                </p>
              ) : (
                <div className="space-y-2">
                  {locError && <p className="text-xs text-destructive">{locError}</p>}
                  {coords && (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs">
                        {geoCheck?.withinBounds ? (
                          <span className="flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="h-4 w-4" />Inside {block?.name} boundary ({Math.round(coords.accuracy)}m accuracy)
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-destructive font-medium">
                            <XCircle className="h-4 w-4" />{geoCheck?.message}
                          </span>
                        )}
                      </div>
                      <CampusBoundaryMap campusLocation={geofence} userLocation={coords} className="h-44 w-full rounded-lg border" />
                    </div>
                  )}
                  {!coords && !locError && (
                    <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5" />Detecting your location...
                    </p>
                  )}
                </div>
              )}

              <Button
                onClick={markAttendance}
                disabled={busy || !hasPasskey || !geofence || !coords || !geoCheck?.withinBounds}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <Fingerprint className="h-4 w-4 mr-1.5" />}
                Mark Hostel Attendance (In)
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-5 space-y-3">
          <p className="text-sm font-semibold">Recent Attendance</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="p-2">Date</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Marked By</th>
                  <th className="p-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id} className="border-b last:border-0">
                    <td className="p-2">{h.date}</td>
                    <td className="p-2">
                      <Badge className={h.status === "IN" ? "bg-emerald-600 text-white hover:bg-emerald-600" : ""} variant={h.status === "OUT" ? "destructive" : "default"}>
                        {h.status}
                      </Badge>
                    </td>
                    <td className="p-2 text-xs text-muted-foreground">
                      {h.source === "PASSKEY" ? "Self (Passkey + Location)" : h.onBehalfOfCaretakerName ? `Warden (${h.onBehalfOfCaretakerName})` : `Warden (${h.markedByName})`}
                    </td>
                    <td className="p-2 text-xs text-muted-foreground">{formatTime(h.markedAtMs)}</td>
                  </tr>
                ))}
                {!history.length && <tr><td colSpan={4} className="p-3 text-xs text-muted-foreground">No attendance records yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
