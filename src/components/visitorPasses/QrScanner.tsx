"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// Reads a visitor pass QR with the phone camera - the browser's own BarcodeDetector where there is one (Android
// Chrome), else jsQR on the video frames (iPhone Safari) - or the pass number typed in. Each read is handed to
// `onRead` once; the same QR is not read again for a few seconds.
interface Detector { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> }

export function QrScanner({ onRead, disabled, autoStart }: { onRead: (raw: string) => void; disabled?: boolean; autoStart?: boolean }) {
  const [on, setOn] = useState(!!autoStart);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const last = useRef<{ v: string; at: number }>({ v: "", at: 0 });
  const readRef = useRef(onRead);
  useEffect(() => { readRef.current = onRead; }, [onRead]);
  const disabledRef = useRef(disabled);
  useEffect(() => { disabledRef.current = disabled; }, [disabled]);

  const hand = useCallback((v: string) => {
    if (disabledRef.current) return;
    const now = Date.now();
    if (v === last.current.v && now - last.current.at < 4000) return;
    last.current = { v, at: now };
    readRef.current(v);
  }, []);

  useEffect(() => {
    if (!on) return;
    if (!navigator.mediaDevices?.getUserMedia) { setError("This browser can't use the camera. Type the pass number below."); setOn(false); return; }
    const Native = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    const detector = Native ? new Native({ formats: ["qr_code"] }) : null;
    let stream: MediaStream | null = null, stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const canvas = document.createElement("canvas");
    (async () => {
      try {
        const jsQR = detector ? null : (await import("jsqr")).default;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        const v = videoRef.current;
        if (!v || stop) return;
        v.srcObject = stream;
        await v.play();
        const tick = async () => {
          if (stop) return;
          try {
            if (v.readyState >= 2 && !disabledRef.current) {
              if (detector) {
                const found = await detector.detect(v);
                if (found[0]?.rawValue) hand(found[0].rawValue);
              } else if (jsQR) {
                const w = Math.min(640, v.videoWidth), h = Math.round((v.videoHeight / v.videoWidth) * w);
                canvas.width = w; canvas.height = h;
                const g = canvas.getContext("2d", { willReadFrequently: true });
                if (g && w && h) {
                  g.drawImage(v, 0, 0, w, h);
                  const code = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
                  if (code?.data) hand(code.data);
                }
              }
            }
          } catch { /* a frame that can't be read is skipped */ }
          timer = setTimeout(tick, 250);
        };
        tick();
      } catch {
        setError("Unable to open the camera. Allow camera access, or type the pass number below.");
        setOn(false);
      }
    })();
    return () => { stop = true; if (timer) clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [on, hand]);

  return (
    <div className="space-y-3">
      <Button type="button" variant={on ? "outline" : "default"} onClick={() => { setError(""); setOn((x) => !x); }}>
        {on ? <CameraOff className="mr-2 h-4 w-4" /> : <Camera className="mr-2 h-4 w-4" />}{on ? "Stop Camera" : "Scan With Camera"}
      </Button>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {on && <video ref={videoRef} className="aspect-square w-full max-w-sm rounded-lg bg-black object-cover" muted playsInline />}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { last.current = { v: "", at: 0 }; hand(typed.trim()); setTyped(""); } }}>
        <Input aria-label="Pass number" placeholder="Pass number, e.g. VP-20261209-001" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={disabled} />
        <Button type="submit" variant="outline" disabled={disabled || !typed.trim()}>Check</Button>
      </form>
    </div>
  );
}
