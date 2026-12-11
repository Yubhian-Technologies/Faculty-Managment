"use client";

import { useEffect, useRef, useState } from "react";
import QRCode from "react-qr-code";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { delayLabel, fmtWhen } from "@/lib/theatre/client";

export interface StudentTicket {
  id: string; code: string; seatId: string; status: "ACTIVE" | "USED" | "CANCELLED"; showId: string;
  movieName: string; posterUrl: string; startsAtMs: number; endsAtMs: number; cancelUntilMs?: number; delayedByMin?: number; showCancelled: boolean;
  canCancel: boolean; canOrderFood: boolean; foodOpensAtMs?: number; foodAvailable?: boolean; studentName: string; rollNumber: string;
}

/** Draws the QR + show details to a PNG and saves it to the phone. */
async function downloadPng(t: StudentTicket, svg: SVGElement) {
  const xml = new XMLSerializer().serializeToString(svg);
  const img = new Image();
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("qr")); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`; });
  const c = document.createElement("canvas");
  c.width = 600; c.height = 780;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#111"; g.textAlign = "center";
  g.font = "bold 30px sans-serif"; g.fillText(t.movieName.slice(0, 30), 300, 60);
  g.font = "20px sans-serif"; g.fillText(fmtWhen(t.startsAtMs), 300, 98);
  g.drawImage(img, 70, 130, 460, 460);
  g.font = "bold 44px sans-serif"; g.fillText(`Seat ${t.seatId}`, 300, 650);
  g.font = "22px sans-serif"; g.fillText(`${t.studentName} (${t.rollNumber})`, 300, 695);
  g.font = "16px sans-serif"; g.fillStyle = "#666"; g.fillText("Valid for this show only. One entry.", 300, 740);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png");
  a.download = `ticket-${t.movieName.replace(/[^a-z0-9]+/gi, "-")}-${t.seatId}.png`;
  a.click();
}

export function TicketCard({ t, over, onCancel, onFood }: { t: StudentTicket; /** The show has ended. */ over?: boolean; onCancel?: () => void; onFood?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const dead = t.status === "CANCELLED" || t.showCancelled || !!over;
  // The Order Food button appears by itself the moment food ordering opens (the show's start), without waiting for the list to refresh.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(i); }, []);
  const foodOpen = t.canOrderFood || (!dead && t.foodAvailable !== false && !!t.foodOpensAtMs && now >= t.foodOpensAtMs && now <= t.endsAtMs);
  return (
    <Card><CardContent className="flex flex-col gap-3 p-4 sm:flex-row">
      <div ref={box} className={`self-center rounded-lg bg-white p-3 ${dead ? "opacity-30" : ""}`}>
        <QRCode value={t.code} size={150} />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate font-semibold">{t.movieName}</p>
        <p className="text-sm text-muted-foreground">{fmtWhen(t.startsAtMs)}</p>
        {t.canCancel && t.cancelUntilMs ? <p className="text-xs text-muted-foreground">Cancel until {fmtWhen(t.cancelUntilMs)}</p> : null}
        {!dead && !foodOpen && (t.foodAvailable === false
          ? <p className="text-xs text-muted-foreground">Food is not served at this show.</p>
          : t.foodOpensAtMs ? <p className="text-xs text-muted-foreground">Food ordering opens {fmtWhen(t.foodOpensAtMs)}</p> : null)}
        <p className="text-2xl font-bold">Seat {t.seatId}</p>
        <div className="flex flex-wrap gap-1">
          {!!t.delayedByMin && !dead && <Badge variant="outline" className="border-amber-500 text-amber-700">Delayed {delayLabel(t.delayedByMin)}</Badge>}
          <Badge variant={t.status === "ACTIVE" && !dead ? "default" : "secondary"}>{t.showCancelled ? "Show Cancelled" : t.status === "CANCELLED" ? "Cancelled" : t.status === "USED" ? "Entered" : over ? "Show Over" : "Valid"}</Badge>
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          {!dead && <Button size="sm" variant="outline" onClick={() => { const s = box.current?.querySelector("svg"); if (s) downloadPng(t, s as SVGElement).catch(() => undefined); }}>Download QR</Button>}
          {!over && foodOpen && onFood && <Button size="sm" onClick={onFood}>Order Food</Button>}
          {!over && t.canCancel && onCancel && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel Ticket</Button>}
        </div>
      </div>
    </CardContent></Card>
  );
}
