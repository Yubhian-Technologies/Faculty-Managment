"use client";

import { useEffect, useState } from "react";
import { Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isStandalone, openDeviceSetup } from "@/lib/push/install";

// Mark Attendance's line about the Home Screen app: the steps themselves are the one device setup card
// (components/notifications/DeviceSetup.tsx). Hidden in the app itself, once added on this browser, or when closed.

const HIDE_KEY = "attendance_home_screen_hidden_v1";

export function AddToHomeScreen() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let hidden = false;
    try { hidden = localStorage.getItem(HIDE_KEY) === "1" || localStorage.getItem("fms-app-added") === "1"; } catch { /* blocked storage: show it */ }
    setShow(!isStandalone() && !hidden);
  }, []);

  if (!show) return null;

  function close() {
    setShow(false);
    try { localStorage.setItem(HIDE_KEY, "1"); } catch { /* blocked storage */ }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
      <span className="flex items-center gap-2">
        <Smartphone className="h-4 w-4 shrink-0 text-primary" />
        Add Vishnu People to your Home Screen: Mark Attendance then opens in one tap, even with no internet.
      </span>
      <div className="flex items-center gap-1">
        <Button size="sm" onClick={openDeviceSetup}>Set Up This Device</Button>
        <Button size="sm" variant="ghost" aria-label="Close" onClick={close}><X className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}
