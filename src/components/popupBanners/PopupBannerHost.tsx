"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Dialog, DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { useAuthStore } from "@/store/authStore";
import { markSeen, wasSeen } from "@/lib/popupBanners/seen";

interface Banner { id: string; title: string; imageUrl: string }

// The College Office's banner, popped up in the dashboard shell: once per device
// per day (flag in localStorage until midnight), one after another when there is
// more than one. A banner is shown only after its image has loaded, so a slow or
// broken image never leaves an empty box - and is not marked as seen.
export function PopupBannerHost() {
  const collegeId = useAuthStore((s) => s.user?.collegeId);
  const [queue, setQueue] = useState<Banner[]>([]);
  const current = queue[0];

  useEffect(() => {
    if (!collegeId) return;
    let cancelled = false;
    fetch("/api/college/popup-banners/active")
      .then((r) => (r.ok ? (r.json() as Promise<{ banners: Banner[] }>) : null))
      .then((d) => {
        for (const b of d?.banners ?? []) {
          if (wasSeen(window.localStorage, b.id)) continue;
          const img = new Image();
          img.onload = () => {
            if (!cancelled) setQueue((q) => (q.some((x) => x.id === b.id) ? q : [...q, b]));
          };
          img.src = b.imageUrl;
        }
      })
      .catch(() => {
        // A missing banner isn't worth an error toast.
      });
    return () => { cancelled = true; };
  }, [collegeId]);

  useEffect(() => {
    if (current) markSeen(window.localStorage, current.id);
  }, [current]);

  if (!current) return null;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) setQueue((q) => q.slice(1)); }}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 focus:outline-none"
        >
          <DialogPrimitive.Title className="sr-only">{current.title}</DialogPrimitive.Title>
          {/* Above the image, so it never covers the artwork. */}
          <div className="mb-2 flex justify-end">
            <DialogPrimitive.Close className="flex h-10 w-10 items-center justify-center rounded-full border bg-background text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <X className="h-5 w-5" />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          </div>
          <img src={current.imageUrl} alt={current.title} className="aspect-video max-h-[80vh] w-full rounded-lg object-contain" />
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
