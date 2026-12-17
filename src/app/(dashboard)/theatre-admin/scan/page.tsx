"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckCircle2, XCircle, Info } from "lucide-react";
import { api, audienceLabel, fmtWhen } from "@/lib/theatre/client";
import type { TheatreShow } from "@/types/theatre";

interface ScanResult { ok: boolean; code?: string; message: string; ticket?: { seatId: string; studentName: string; rollNumber: string } }
/** What the popup shows after a ticket is read. Scanning waits until the admin presses Done. */
interface Outcome { kind: "ok" | "info" | "bad"; title: string; lines: string[] }
interface Detector { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> }

// The show picked here decides what is valid: a QR from any other show is refused by the server.
export default function ScanPage() {
  const q = useQuery({ queryKey: ["theatre-shows"], queryFn: () => api<{ shows: TheatreShow[] }>("/api/college/theatre/shows") });
  const [loadedAt] = useState(() => Date.now());
  const shows = (q.data?.shows ?? []).filter((s) => s.status !== "CANCELLED" && s.status !== "DRAFT" && s.endsAtMs > loadedAt - 6 * 3600_000);
  const [showId, setShowId] = useState("");
  const [code, setCode] = useState("");
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const busyRef = useRef(false);
  const showRef = useRef("");
  useEffect(() => { showRef.current = showId; }, [showId]);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("showId");
    if (fromUrl) setShowId(fromUrl);
  }, []);

  const submit = useCallback(async (raw: string) => {
    if (busyRef.current || !showRef.current) return;
    busyRef.current = true;
    try {
      const r = await api<ScanResult>("/api/college/theatre/scan", "POST", { showId: showRef.current, code: raw });
      if (r.ok) {
        setOutcome({
          kind: "ok", title: "Ticket Accepted",
          lines: r.ticket ? [`Seat ${r.ticket.seatId}`, r.ticket.studentName, r.ticket.rollNumber] : [r.message],
        });
      } else if (r.code === "JUST_ADMITTED") {
        // Not a fault: the same ticket was read twice. The first read already let the student in.
        setOutcome({ kind: "info", title: "Already Scanned", lines: [r.message] });
      } else {
        setOutcome({ kind: "bad", title: "Ticket Not Accepted", lines: [r.message] });
      }
    } catch (e) {
      setOutcome({ kind: "bad", title: "Unable to Check the Ticket", lines: [(e as Error).message] });
    }
    // No timer: the popup keeps the scanner paused (busyRef stays set) until Done, so every ticket is clearly confirmed.
  }, []);

  const done = () => { setOutcome(null); busyRef.current = false; };

  useEffect(() => {
    if (!camera) return;
    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) { setCameraError("This browser cannot scan with the camera. Type the ticket code below."); setCamera(false); return; }
    const detector = new Detector({ formats: ["qr_code"] });
    let stream: MediaStream | null = null, stop = false, timer: ReturnType<typeof setTimeout>;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
        const tick = async () => {
          if (stop) return;
          try {
            if (videoRef.current && !busyRef.current) {
              const found = await detector.detect(videoRef.current);
              if (found[0]?.rawValue) await submit(found[0].rawValue);
            }
          } catch { /* a frame that cannot be read is skipped */ }
          timer = setTimeout(tick, 300);
        };
        tick();
      } catch { setCameraError("Unable to open the camera. Allow camera access, or type the ticket code below."); setCamera(false); }
    })();
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [camera, submit]);

  return (
    <div className="space-y-6">
      <PageHeader title="Scan Tickets" description="Pick the show at the door, then scan each student's QR code. A ticket works once, for its own show only." />
      <Card><CardContent className="space-y-4 p-4">
        <div className="space-y-1.5">
          <Label htmlFor="show">Show</Label>
          <select id="show" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={showId} onChange={(e) => { setShowId(e.target.value); }}>
            <option value="">Select a show</option>
            {shows.map((s) => <option key={s.id} value={s.id}>{s.movieName} - {audienceLabel(s.audience)} - {fmtWhen(s.startsAtMs)}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!showId} onClick={() => { setCameraError(""); setCamera((v) => !v); }}>{camera ? "Stop Camera" : "Scan With Camera"}</Button>
        </div>
        {cameraError && <p className="text-sm text-destructive">{cameraError}</p>}
        {camera && <video ref={videoRef} className="aspect-video w-full max-w-md rounded-lg bg-black object-cover" muted playsInline />}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(code); setCode(""); }}>
          <Input aria-label="Ticket code" placeholder="Ticket code" value={code} onChange={(e) => setCode(e.target.value)} disabled={!showId} />
          <Button type="submit" variant="outline" disabled={!showId || !code.trim()}>Check</Button>
        </form>
      </CardContent></Card>
      <Dialog open={!!outcome} onOpenChange={(o) => { if (!o) done(); }}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()} className="w-[calc(100vw-2rem)] mx-0 rounded-2xl sm:w-full max-w-sm text-center">
          <DialogHeader className="items-center space-y-3 text-center sm:text-center">
            {outcome?.kind === "ok" && <CheckCircle2 className="h-16 w-16 text-green-600" aria-hidden />}
            {outcome?.kind === "bad" && <XCircle className="h-16 w-16 text-destructive" aria-hidden />}
            {outcome?.kind === "info" && <Info className="h-16 w-16 text-amber-600" aria-hidden />}
            <DialogTitle className="text-xl">{outcome?.title}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-1">
                {outcome?.lines.map((l, i) => <p key={i} className={outcome.kind === "ok" && i === 0 ? "text-2xl font-bold text-foreground" : "text-sm"}>{l}</p>)}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="sm:justify-center"><Button autoFocus onClick={done} className="min-w-32">Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
