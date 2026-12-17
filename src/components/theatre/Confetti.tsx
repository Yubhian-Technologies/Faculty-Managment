"use client";

import { useState } from "react";

const COLOURS = ["#2563eb", "#f59e0b", "#16a34a", "#ef4444", "#a855f7", "#06b6d4", "#ec4899"];

interface Piece { dx: number; dy: number; rot: number; size: number; colour: string; delay: number; dur: number; round: boolean }

/** A one-off burst of small coloured paper from the middle of the screen that then drifts down and fades. Decorative: no clicks, hidden for people who asked for less motion. */
export function Confetti({ count = 70 }: { count?: number }) {
  const [pieces] = useState<Piece[]>(() =>
    Array.from({ length: count }, () => {
      const angle = Math.random() * Math.PI * 2, reach = 120 + Math.random() * 280;
      return {
        dx: Math.cos(angle) * reach,
        dy: Math.sin(angle) * reach - 80,
        rot: (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 720),
        size: 6 + Math.random() * 6,
        colour: COLOURS[Math.floor(Math.random() * COLOURS.length)],
        delay: Math.random() * 0.15,
        dur: 1.8 + Math.random() * 1.2,
        round: Math.random() < 0.3,
      };
    }),
  );
  return (
    <div className="fx-confetti pointer-events-none fixed inset-0 z-[100] overflow-hidden" aria-hidden>
      {pieces.map((p, i) => (
        <i
          key={i}
          className="fx-confetti-piece absolute left-1/2 top-1/2"
          style={{
            width: p.size, height: p.round ? p.size : p.size * 0.45, background: p.colour, borderRadius: p.round ? "9999px" : 2,
            animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`,
            ["--dx" as string]: `${p.dx}px`, ["--dy" as string]: `${p.dy}px`, ["--rot" as string]: `${p.rot}deg`,
          }}
        />
      ))}
    </div>
  );
}
