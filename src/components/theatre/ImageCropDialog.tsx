"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const STAGE_MAX = 320; // longest side of the picture as shown
const MIN_W = 48;

/**
 * Lets the admin crop a picture before it is uploaded. The whole picture is shown with a frame of the card's shape
 * (`aspect`) on top: drag the frame to move it, drag a corner to resize it. What is inside the frame is exactly what is
 * saved (a JPEG `outWidth` pixels wide), so a poster always fits its card.
 */
type Props = { aspect: number; outWidth: number; title?: string; onCancel: () => void; onDone: (cropped: File) => void };

export function ImageCropDialog({ file, ...rest }: Props & { file: File | null }) {
  return (
    <Dialog open={!!file} onOpenChange={(o) => { if (!o) rest.onCancel(); }}>
      <DialogContent className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full max-w-md" onInteractOutside={(e) => e.preventDefault()}>
        {/* A new picture is a new cropper: its frame starts fresh. */}
        {file && <Cropper key={`${file.name}-${file.size}-${file.lastModified}`} file={file} {...rest} />}
      </DialogContent>
    </Dialog>
  );
}

type Rect = { x: number; y: number; w: number };
type Drag = { mode: "move" | "resize"; px: number; py: number; start: Rect; sx: number; sy: number };

function Cropper({ file, aspect, outWidth, title = "Crop the Picture", onCancel, onDone }: Props & { file: File }) {
  // Read the file into a data address. (An object URL revoked by React's double-run of effects in development left the frame blank.)
  const [src, setSrc] = useState("");
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [rect, setRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    let live = true;
    const r = new FileReader();
    r.onload = () => { if (live && typeof r.result === "string") setSrc(r.result); };
    r.readAsDataURL(file);
    return () => { live = false; r.abort(); };
  }, [file]);

  // The picture as shown: fitted inside STAGE_MAX x STAGE_MAX.
  const fit = natural ? Math.min(STAGE_MAX / natural.w, STAGE_MAX / natural.h, 1) : 1;
  const W = natural ? Math.round(natural.w * fit) : 0, H = natural ? Math.round(natural.h * fit) : 0;

  function onLoad(e: React.SyntheticEvent<HTMLImageElement>) {
    const n = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
    const f = Math.min(STAGE_MAX / n.w, STAGE_MAX / n.h, 1);
    const w0 = Math.round(n.w * f), h0 = Math.round(n.h * f);
    const w = Math.min(w0, h0 * aspect);
    setNatural(n);
    setRect({ x: (w0 - w) / 2, y: (h0 - w / aspect) / 2, w });
  }

  const clampMove = (r: Rect): Rect => ({ ...r, x: Math.min(W - r.w, Math.max(0, r.x)), y: Math.min(H - r.w / aspect, Math.max(0, r.y)) });

  function begin(e: React.PointerEvent, mode: Drag["mode"], sx = 1, sy = 1) {
    if (!rect) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, px: e.clientX, py: e.clientY, start: rect, sx, sy };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.px, dy = e.clientY - d.py;
    if (d.mode === "move") { setRect(clampMove({ ...d.start, x: d.start.x + dx, y: d.start.y + dy })); return; }
    // Resize: the corner opposite the one being dragged stays put; the frame keeps its shape.
    const h0 = d.start.w / aspect;
    const ax = d.sx > 0 ? d.start.x : d.start.x + d.start.w, ay = d.sy > 0 ? d.start.y : d.start.y + h0;
    const rectBox = stage.current?.getBoundingClientRect();
    const px = rectBox ? e.clientX - rectBox.left : ax, py = rectBox ? e.clientY - rectBox.top : ay;
    const room = Math.min(d.sx > 0 ? W - ax : ax, (d.sy > 0 ? H - ay : ay) * aspect);
    const w = Math.max(MIN_W, Math.min(room, Math.max(d.sx * (px - ax), d.sy * (py - ay) * aspect)));
    setRect({ x: d.sx > 0 ? ax : ax - w, y: d.sy > 0 ? ay : ay - w / aspect, w });
  }
  const end = () => { drag.current = null; };

  async function done() {
    if (!natural || !rect) return;
    setBusy(true);
    try {
      const img = new Image();
      await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("image")); img.src = src; });
      const outH = Math.round(outWidth / aspect);
      const canvas = document.createElement("canvas");
      canvas.width = outWidth; canvas.height = outH;
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#fff"; g.fillRect(0, 0, outWidth, outH);
      g.imageSmoothingQuality = "high";
      const k = 1 / fit; // shown pixels -> picture pixels
      g.drawImage(img, rect.x * k, rect.y * k, rect.w * k, (rect.w / aspect) * k, 0, 0, outWidth, outH);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
      if (blob) onDone(new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.jpg`, { type: "image/jpeg" }));
    } finally { setBusy(false); }
  }

  const corners: { sx: number; sy: number; pos: string; cursor: string }[] = [
    { sx: -1, sy: -1, pos: "-left-2 -top-2", cursor: "cursor-nwse-resize" },
    { sx: 1, sy: -1, pos: "-right-2 -top-2", cursor: "cursor-nesw-resize" },
    { sx: -1, sy: 1, pos: "-bottom-2 -left-2", cursor: "cursor-nesw-resize" },
    { sx: 1, sy: 1, pos: "-bottom-2 -right-2", cursor: "cursor-nwse-resize" },
  ];

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Drag the frame to move it and drag a corner to resize it. What is inside the frame is what gets saved.</DialogDescription>
      </DialogHeader>
      <div className="flex min-h-[200px] justify-center">
        <div ref={stage} className="relative touch-none select-none overflow-hidden rounded-md bg-muted" style={natural ? { width: W, height: H } : { width: STAGE_MAX, height: 200 }}>
          {src && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="" draggable={false} onLoad={onLoad} className="pointer-events-none absolute inset-0 h-full w-full max-w-none" style={natural ? undefined : { opacity: 0 }} />
          )}
          {rect && (
            <div
              className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(15,23,42,0.55)]"
              style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.w / aspect }}
              onPointerDown={(e) => begin(e, "move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
            >
              {/* Thirds guide, to line a face or title up. */}
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3" aria-hidden>
                {Array.from({ length: 9 }, (_, i) => <i key={i} className="border border-white/30" />)}
              </div>
              {corners.map((c) => (
                <span
                  key={`${c.sx}${c.sy}`}
                  className={`absolute h-4 w-4 rounded-sm border-2 border-primary bg-white shadow ${c.pos} ${c.cursor}`}
                  onPointerDown={(e) => begin(e, "resize", c.sx, c.sy)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <DialogFooter className="gap-2 sm:justify-end">
        <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button onClick={done} disabled={busy || !rect}>{busy ? "Preparing..." : "Use This Picture"}</Button>
      </DialogFooter>
    </>
  );
}
