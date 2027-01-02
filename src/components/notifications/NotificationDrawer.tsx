"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Bell, BellRing, CheckCheck, Settings, X } from "lucide-react";
import { formatDateTime } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import { deviceFacts, openDeviceSetup } from "@/lib/push/install";
import { isSetupRole, setupAlertsText, setupSteps } from "@/lib/push/setup";
import { PushSettingsPanel } from "@/components/notifications/PushSettingsPanel";
import { useNotifications } from "@/hooks/useNotifications";
import { useUIStore } from "@/store/uiStore";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function NotificationDrawer() {
  const { notificationDrawerOpen, setNotificationDrawerOpen } = useUIStore();
  const { notifications, unreadCount, markRead, markAllRead, loading } =
    useNotifications({ withList: notificationDrawerOpen });
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const router = useRouter();
  const [showSettings, setShowSettings] = useState(false);
  const role = useAuthStore((s) => s.user?.role);
  // "Set up this device" card: while the Home Screen app or notifications are not done on this device.
  const [needsSetup, setNeedsSetup] = useState(false);
  useEffect(() => {
    if (!notificationDrawerOpen) { setShowSettings(false); return; }
    if (uid) setNeedsSetup(isSetupRole(role) && !setupSteps(deviceFacts(uid, role)).complete);
  }, [notificationDrawerOpen, uid, role, showSettings]);

  const setUp = () => { setNotificationDrawerOpen(false); openDeviceSetup(); };


  const open = (n: (typeof notifications)[number]) => {
    if (!n.read) void markRead(n.id);
    // Only a page of this app ("/documents/..."), never an outside address.
    if (n.link && /^\/(?!\/)/.test(n.link)) {
      setNotificationDrawerOpen(false);
      router.push(n.link);
    }
  };

  return (
    <>
      {notificationDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40"
          onClick={() => setNotificationDrawerOpen(false)}
        />
      )}
      <div
        role="dialog"
        aria-label="Notifications"
        inert={!notificationDrawerOpen}
        className={cn(
          "fixed top-0 right-0 z-50 h-full w-full sm:w-96 bg-background border-l shadow-xl transition-transform duration-300 flex flex-col",
          notificationDrawerOpen ? "translate-x-0" : "translate-x-full"
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between h-16 px-4 border-b shrink-0">
          <div className="flex items-center gap-2">
            {showSettings ? (
              <Button variant="ghost" size="icon" aria-label="Back to Notifications" onClick={() => setShowSettings(false)}>
                <ArrowLeft className="h-5 w-5" />
              </Button>
            ) : (
              <Bell className="h-5 w-5 text-primary" />
            )}
            <h2 className="font-semibold">{showSettings ? "Notification Settings" : "Notifications"}</h2>
            {!showSettings && unreadCount > 0 && (
              <span className="bg-primary text-primary-foreground text-xs rounded-full px-2 py-0.5">
                {unreadCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            {!showSettings && unreadCount > 0 && (
              <Button variant="ghost" size="sm" onClick={markAllRead}>
                <CheckCheck className="h-4 w-4 mr-1" />
                Mark All Read
              </Button>
            )}
            {!showSettings && (
              <Button variant="ghost" size="icon" aria-label="Notification Settings" onClick={() => setShowSettings(true)}>
                <Settings className="h-5 w-5" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close Notifications"
              onClick={() => setNotificationDrawerOpen(false)}
            >
              <X className="h-5 w-5" />
            </Button>
          </div>
        </div>

        {/* Notifications list */}
        <div className="flex-1 overflow-y-auto">
          {showSettings ? (
            <PushSettingsPanel />
          ) : (
          <>
          {needsSetup && (
            <div className="m-4 rounded-md border border-primary/30 bg-primary/5 p-3">
              <div className="flex items-start gap-3">
                <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">Set Up This Device</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Add Vishnu People to your Home Screen and get {setupAlertsText(role)} even when it is closed.</p>
                </div>
              </div>
              <Button size="sm" className="mt-3 w-full" onClick={setUp}>Set Up This Device</Button>
            </div>
          )}
          {loading && notifications.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground text-sm">Loading...</div>
          ) : notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
              <Bell className="h-12 w-12 text-muted-foreground/30" />
              <p className="text-muted-foreground text-sm">No notifications yet.</p>
            </div>
          ) : (
            <ul className="divide-y">
              {notifications.map((n) => (
                <li
                  key={n.id}
                  className={cn(
                    "p-4 cursor-pointer hover:bg-muted/40 transition-colors",
                    !n.read && "bg-primary/5 border-l-2 border-l-primary"
                  )}
                  role="button"
                  tabIndex={0}
                  onClick={() => open(n)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(n); } }}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={cn(
                        "h-2 w-2 rounded-full mt-1.5 shrink-0",
                        n.read ? "bg-muted" : "bg-primary"
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <p className={cn("text-sm leading-snug", n.read ? "font-normal text-muted-foreground" : "font-semibold")}>
                        {n.title}
                        {!n.read && <span className="sr-only"> (unread)</span>}
                      </p>
                      <p className="text-sm text-muted-foreground mt-0.5 leading-snug">
                        {n.message}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1.5">
                        {formatDateTime(n.createdAt)}
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          </>
          )}
        </div>
      </div>
    </>
  );
}
