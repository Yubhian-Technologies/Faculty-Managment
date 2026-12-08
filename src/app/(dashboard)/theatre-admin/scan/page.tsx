"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BackButton } from "@/components/theatre/BackButton";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { api, audienceLabel, fmtWhen } from "@/lib/theatre/client";
import type { TheatreShow } from "@/types/theatre";

interface ScanResult { ok: boolean; code?: string; message: string; ticket?: { seatId: string; studentName: string; rollNumber: string } }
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
        toast({ title: r.ticket ? `Entry allowed: seat ${r.ticket.seatId}, ${r.ticket.studentName} (${r.ticket.rollNumber}).` : r.message });
      } else if (r.code === "JUST_ADMITTED") {
        // Not a fault: the same ticket was read twice. Neutral notice, the first read already let the student in.
        toast({ title: r.message });
      } else {
        toast({ variant: "destructive", title: r.message });
      }
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      // Hold the result on screen a moment so the same QR is not read twice.
      setTimeout(() => { busyRef.current = false; }, 2500);
    }
  }, []);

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
      <div className="-mb-3"><BackButton fallbackHref="/theatre-admin/shows" /></div>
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
    </div>
  );
}
