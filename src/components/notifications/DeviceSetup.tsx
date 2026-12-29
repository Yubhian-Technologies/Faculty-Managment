"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BellRing, Check, Copy, MoreVertical, Share, SquarePlus, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { useAuthStore } from "@/store/authStore";
import { refreshPush, turnOnPush } from "@/lib/push/client";
import { deviceFacts, markAppAdded, onInstallChange, OPEN_SETUP_EVENT, promptInstall } from "@/lib/push/install";
import {
  afterLater, isSetupRole, setupAlertsText, setupSteps, shouldShowSetup, type DeviceFacts, type SetupMemory, type SetupSteps,
} from "@/lib/push/setup";
import { cn } from "@/lib/utils";

// "Set Up Vishnu People on This Device": 1. Add to Home Screen, 2. Turn On Notifications (rules in lib/push/setup.ts).
// Opens by itself a few seconds after the first visit on a device, until both are done (Later = 3 days, at most 3
// times); always from Bell > Settings, the Settings menu and Mark Attendance (openDeviceSetup). Every login, students too.

const memoryKey = (uid: string) => `fms-device-setup:${uid}`;
const readMemory = (uid: string): SetupMemory => {
  try { return JSON.parse(localStorage.getItem(memoryKey(uid)) ?? "{}") as SetupMemory; } catch { return {}; }
};
const writeMemory = (uid: string, m: SetupMemory) => { try { localStorage.setItem(memoryKey(uid), JSON.stringify(m)); } catch { /* private mode */ } };

export function DeviceSetup() {
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const role = useAuthStore((s) => s.user?.role);
  const readOnly = useAuthStore((s) => s.user?.readOnlyAccess === true);
  const allowed = !!uid && isSetupRole(role) && !readOnly;
  const [open, setOpen] = useState(false);
  const [facts, setFacts] = useState<DeviceFacts | null>(null);
  const [busy, setBusy] = useState<"install" | "push" | null>(null);

  const refresh = useCallback(() => { if (uid) setFacts(deviceFacts(uid)); }, [uid]);

  // By itself: a moment after the page settles, so it never covers the first screen while it loads.
  useEffect(() => {
    if (!allowed) return;
    void refreshPush(uid);
    const t = setTimeout(() => {
      const f = deviceFacts(uid);
      setFacts(f);
      if (shouldShowSetup(setupSteps(f), readMemory(uid), Date.now())) setOpen(true);
    }, 4000);
    return () => clearTimeout(t);
  }, [allowed, uid]);

  // From a button anywhere, and whenever the browser's state may have changed.
  useEffect(() => {
    if (!allowed) return;
    const show = () => { refresh(); setOpen(true); };
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener(OPEN_SETUP_EVENT, show);
    document.addEventListener("visibilitychange", onVisible);
    const off = onInstallChange(refresh);
    return () => { window.removeEventListener(OPEN_SETUP_EVENT, show); document.removeEventListener("visibilitychange", onVisible); off(); };
  }, [allowed, refresh]);

  if (!allowed || !open || !facts) return null;
  const steps = setupSteps(facts);

  const later = () => {
    if (!steps.complete) writeMemory(uid, afterLater(readMemory(uid), Date.now()));
    setOpen(false);
  };
  const install = async () => {
    setBusy("install");
    const added = await promptInstall();
    setBusy(null);
    refresh();
    if (added) toast({ variant: "success", title: "Vishnu People added to this device." });
  };
  const turnOn = async () => {
    setBusy("push");
    const r = await turnOnPush(uid);
    setBusy(null);
    refresh();
    if (!r.ok) toast({ variant: "destructive", title: r.error });
    else toast({ variant: "success", title: "Notifications turned on on this device." });
  };

  return (
    <div role="dialog" aria-label="Set Up Vishnu People on This Device"
      className="fixed inset-x-2 bottom-2 z-50 max-h-[85vh] overflow-y-auto rounded-md border bg-background p-4 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[400px]">
      <div className="flex items-start gap-3">
        <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Set Up Vishnu People on This Device</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Open it in one tap from your Home Screen, and get {setupAlertsText(role)} even when it is closed.
          </p>
        </div>
        <button type="button" aria-label="Close" className="text-muted-foreground hover:text-foreground" onClick={later}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <ol className="mt-4 space-y-3">
        <Step n={1} done={steps.install === "done"} title={steps.installOptional ? "Install the App (Optional)" : "Add to Home Screen"}>
          <InstallBody steps={steps} busy={busy === "install"} onInstall={install} onAdded={() => { markAppAdded(); refresh(); }} />
        </Step>
        <Step n={2} done={steps.push === "done"} title="Turn On Notifications">
          <PushBody steps={steps} facts={facts} busy={busy === "push"} onTurnOn={turnOn} />
        </Step>
      </ol>

      <div className="mt-4 flex items-center justify-end gap-2">
        {steps.complete ? (
          <>
            <span className="mr-auto text-xs text-muted-foreground">This device is set up.</span>
            <Button size="sm" onClick={() => setOpen(false)}>Done</Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={later}>Later</Button>
        )}
      </div>
    </div>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={cn(
        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
        done ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground",
      )}>
        {done ? <Check className="h-3.5 w-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-medium", done && "text-muted-foreground")}>{title}</p>
        <div className="mt-1 text-xs text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

function InstallBody({ steps, busy, onInstall, onAdded }: { steps: SetupSteps; busy: boolean; onInstall: () => void; onAdded: () => void }) {
  switch (steps.install) {
    case "done":
      return <p>Added. Open Vishnu People from its icon on this device.</p>;
    case "prompt":
      return (
        <>
          <p>{steps.installOptional ? "Opens in its own window, like an app." : "An icon on your Home Screen that opens Vishnu People in one tap."}</p>
          <Button size="sm" className="mt-2" disabled={busy} onClick={onInstall}>{steps.installOptional ? "Install" : "Add"}</Button>
        </>
      );
    case "ios-steps":
      return (
        <>
          <ul className="space-y-1.5">
            <IconLine icon={<Share className="h-4 w-4" />}>Tap the <strong className="text-foreground">Share</strong> button in Safari (the square with an arrow).</IconLine>
            <IconLine icon={<SquarePlus className="h-4 w-4" />}>Scroll down and tap <strong className="text-foreground">Add to Home Screen</strong>.</IconLine>
            <IconLine icon={<Check className="h-4 w-4" />}>Tap <strong className="text-foreground">Add</strong>, then open Vishnu People from the new icon.</IconLine>
          </ul>
          <Button size="sm" variant="outline" className="mt-2" onClick={onAdded}>Already Added</Button>
        </>
      );
    case "open-safari":
      return (
        <>
          <p>Only Safari can add it to the Home Screen. Open this page in Safari, then come back to these steps.</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => {
            void navigator.clipboard?.writeText(window.location.origin).then(
              () => toast({ variant: "success", title: "Link copied. Paste it in Safari." }),
              () => toast({ variant: "destructive", title: `Unable to copy the link. Type ${window.location.host} in Safari.` }),
            );
          }}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy Link</Button>
        </>
      );
    default:
      return (
        <>
          <ul className="space-y-1.5">
            <IconLine icon={<MoreVertical className="h-4 w-4" />}>Tap the browser menu (the three dots at the top right).</IconLine>
            <IconLine icon={<SquarePlus className="h-4 w-4" />}>Tap <strong className="text-foreground">Add to Home screen</strong> or <strong className="text-foreground">Install app</strong>, then <strong className="text-foreground">Add</strong>.</IconLine>
          </ul>
          <Button size="sm" variant="outline" className="mt-2" onClick={onAdded}>Already Added</Button>
        </>
      );
  }
}

function PushBody({ steps, facts, busy, onTurnOn }: { steps: SetupSteps; facts: DeviceFacts; busy: boolean; onTurnOn: () => void }) {
  switch (steps.push) {
    case "done":
      return <p>On. Alerts come to this device; choose which ones in Bell &gt; Settings.</p>;
    case "ready":
      return (
        <>
          <p>Your browser will ask: choose <strong className="text-foreground">Allow</strong>.</p>
          <Button size="sm" className="mt-2" disabled={busy} onClick={onTurnOn}><BellRing className="mr-1.5 h-3.5 w-3.5" />Turn On</Button>
        </>
      );
    case "after-install":
      return <p>On iPhone and iPad, alerts come only to the Home Screen app. After step 1, open Vishnu People from its icon; this step is waiting there.</p>;
    case "blocked":
      return facts.standalone
        ? <p>Notifications are blocked for Vishnu People. Open the phone&apos;s Settings &gt; Notifications &gt; Vishnu People (or Chrome &gt; Site settings), allow them, then come back.</p>
        : <p>Notifications are blocked for this site. Tap the lock icon at the left of the address bar, set Notifications to <strong className="text-foreground">Allow</strong>, then reload the page.</p>;
    default:
      return facts.push === "not-configured"
        ? <p>Notifications are not set up for this site yet. Contact the administrator.</p>
        : <p>This browser cannot show notifications. Use Chrome, Edge or Firefox.</p>;
  }
}

function IconLine({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border bg-muted/40 text-foreground">{icon}</span>
      <span className="pt-1">{children}</span>
    </li>
  );
}
