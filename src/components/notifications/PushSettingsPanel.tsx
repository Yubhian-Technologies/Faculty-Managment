"use client";

import { useEffect, useState } from "react";
import { BellRing, Smartphone, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { useAuthStore } from "@/store/authStore";
import { DEFAULT_QUIET, pushGroupLabel, pushGroupsFor, type PushGroup, type PushPrefs } from "@/lib/push/groups";
import { pushState, thisDeviceId, turnOffPush, turnOnPush, type PushState } from "@/lib/push/client";
import { formatDateTime } from "@/lib/utils";
import { openDeviceSetup } from "@/lib/push/install";

interface DeviceRow { id: string; platform: string; app?: boolean; addedAt: string; lastSeenAt: string }

const STATE_TEXT: Record<PushState, string> = {
  on: "Alerts come to this device even when Vishnu People is closed.",
  off: "Turn on to get alerts on this device even when Vishnu People is closed.",
  denied: "Notifications are blocked for this site. Allow them in the browser's site settings (the lock icon beside the address), then reload.",
  unsupported: "This browser cannot show notifications. Use Chrome, Edge or Firefox, or the Home Screen app on iPhone.",
  "needs-install": "On iPhone and iPad, alerts come only to the Home Screen app: tap Share, then Add to Home Screen, open Vishnu People from there and turn them on.",
  "not-configured": "Notifications are not set up for this site yet. Contact the administrator.",
};

const PLATFORM_LABEL: Record<string, string> = { android: "Android Phone", ios: "iPhone / iPad", desktop: "Computer", other: "Device" };

/** This device's push switch, the person's alert groups and quiet hours (saved for every device). */
export function PushSettingsPanel() {
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const role = useAuthStore((s) => s.user?.role);
  const [state, setState] = useState<PushState>("unsupported");
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<PushPrefs>({});
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = async () => {
    try {
      const res = await fetch("/api/push/devices");
      if (!res.ok) return;
      const data = (await res.json()) as { prefs?: PushPrefs; devices?: DeviceRow[] };
      setPrefs(data.prefs ?? {});
      setDevices(data.devices ?? []);
    } catch { /* shown as empty */ }
  };

  useEffect(() => {
    if (!uid) return;
    setState(pushState(uid));
    void load();
  }, [uid]);

  const toggleDevice = async () => {
    if (!uid) return;
    setBusy(true);
    try {
      if (state === "on") {
        await turnOffPush(uid);
        toast({ variant: "success", title: "Notifications turned off on this device." });
      } else {
        const r = await turnOnPush(uid);
        if (!r.ok) toast({ variant: "destructive", title: r.error });
        else toast({ variant: "success", title: "Notifications turned on on this device." });
      }
    } finally {
      setState(pushState(uid));
      await load();
      setBusy(false);
    }
  };

  const quiet = prefs.quiet === undefined ? DEFAULT_QUIET : prefs.quiet;
  const groupOn = (g: PushGroup) => prefs.groups?.[g] !== false;

  const save = async (next: PushPrefs) => {
    setPrefs(next);
    setSaving(true);
    try {
      const res = await fetch("/api/push/devices", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefs: next }) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) toast({ variant: "destructive", title: data.error || "Unable to save notification settings. Try again." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <section className="rounded-md border p-3">
        <div className="flex items-start gap-3">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Notifications on This Device</p>
            <p className="mt-1 text-xs text-muted-foreground">{STATE_TEXT[state]}</p>
          </div>
        </div>
        {(state === "on" || state === "off") && (
          <Button size="sm" className="mt-3 w-full" variant={state === "on" ? "outline" : "default"} disabled={busy} onClick={toggleDevice}>
            {state === "on" ? "Turn Off on This Device" : "Turn On Notifications"}
          </Button>
        )}
        {devices.length > 0 && (
          <Button
            size="sm" variant="outline" className="mt-2 w-full" disabled={testing}
            onClick={async () => {
              setTesting(true);
              try {
                const res = await fetch("/api/push/test", { method: "POST" });
                const data = (await res.json().catch(() => ({}))) as { sent?: number; error?: string };
                if (!res.ok) toast({ variant: "destructive", title: data.error || "Unable to send the test notification. Try again." });
                else if (!data.sent) toast({ variant: "destructive", title: "Unable to reach any of your devices. Turn notifications off and on again on this device." });
                else toast({ variant: "success", title: `Test notification sent to ${data.sent} device${data.sent === 1 ? "" : "s"}.` });
              } finally {
                setTesting(false);
              }
            }}
          >
            Send Test Notification
          </Button>
        )}
        {/* Home Screen app + notifications, step by step (components/notifications/DeviceSetup.tsx). */}
        <Button size="sm" variant="ghost" className="mt-2 w-full" onClick={openDeviceSetup}>Set Up This Device</Button>
      </section>

      <section className={prefs.enabled === false ? "opacity-60" : ""}>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="push-all" className="text-sm font-medium">Push Alerts to My Devices</Label>
          <Switch id="push-all" checked={prefs.enabled !== false} disabled={saving} onCheckedChange={(v) => save({ ...prefs, enabled: v })} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Everything still shows here in the bell.</p>
        <ul className="mt-3 flex flex-col gap-3">
          {pushGroupsFor(role).map((g) => (
            <li key={g} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Label htmlFor={`push-${g}`} className="text-sm">{pushGroupLabel(g, role).label}</Label>
                <p className="text-xs text-muted-foreground">{pushGroupLabel(g, role).help}</p>
              </div>
              <Switch
                id={`push-${g}`} checked={groupOn(g)} disabled={saving || prefs.enabled === false}
                onCheckedChange={(v) => save({ ...prefs, groups: { ...(prefs.groups ?? {}), [g]: v } })}
              />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="push-quiet" className="text-sm font-medium">Quiet Hours</Label>
          <Switch id="push-quiet" checked={!!quiet} disabled={saving} onCheckedChange={(v) => save({ ...prefs, quiet: v ? { ...DEFAULT_QUIET } : null })} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">No push alerts in these hours, except a class about to start. They wait in the bell.</p>
        {quiet && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="quiet-from" className="text-xs">From</Label>
              <Input id="quiet-from" type="time" value={quiet.from} disabled={saving} onChange={(e) => e.target.value && save({ ...prefs, quiet: { from: e.target.value, to: quiet.to } })} />
            </div>
            <div>
              <Label htmlFor="quiet-to" className="text-xs">To</Label>
              <Input id="quiet-to" type="time" value={quiet.to} disabled={saving} onChange={(e) => e.target.value && save({ ...prefs, quiet: { from: quiet.from, to: e.target.value } })} />
            </div>
          </div>
        )}
      </section>

      {devices.length > 0 && (
        <section>
          <p className="text-sm font-medium">My Devices</p>
          <ul className="mt-2 flex flex-col gap-2">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  {d.platform === "desktop" ? <Monitor className="h-4 w-4 text-muted-foreground" /> : <Smartphone className="h-4 w-4 text-muted-foreground" />}
                  <div className="min-w-0">
                    <p className="text-sm">{PLATFORM_LABEL[d.platform] ?? "Device"}{d.app ? " - Home Screen App" : ""}{d.id === thisDeviceId(uid) ? " (This Device)" : ""}</p>
                    <p className="text-xs text-muted-foreground">Last used {formatDateTime(new Date(d.lastSeenAt))}</p>
                  </div>
                </div>
                <Button
                  size="sm" variant="ghost"
                  onClick={async () => {
                    // This browser itself: turned off here too, so it does not put itself back on the next load.
                    if (d.id === thisDeviceId(uid)) await turnOffPush(uid);
                    else await fetch("/api/push/devices", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: d.id }) });
                    toast({ variant: "success", title: "Device removed." });
                    setState(pushState(uid));
                    await load();
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
