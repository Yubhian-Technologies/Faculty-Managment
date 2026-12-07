"use client";

import { rowLabel, rowSeatCounts, seatLabel } from "@/lib/theatre/rules";

const AISLE = 80;

interface Props {
  rows: number;
  seatsPerRow: number;
  /** Seats in each row, A first. Absent = every row has `seatsPerRow`. */
  rowSeats?: number[] | null;
  blocked: string[];
  /** Seats booked by anyone (the student's own are also listed in `mine`). */
  taken?: string[];
  mine?: string[];
  selected?: string[];
  onToggle?: (seatId: string) => void;
  /** admin view: show who sits where */
  names?: Record<string, string>;
}

// Row A is nearest the screen. Free = colourless, booked by someone else = red,
// booked by this student = green, being picked right now = blue. Shorter rows are centred.
export function SeatMap({ rows, seatsPerRow, rowSeats, blocked, taken = [], mine = [], selected = [], onToggle, names }: Props) {
  const skip = new Set(blocked), took = new Set(taken), own = new Set(mine), pick = new Set(selected);
  const counts = rowSeatCounts({ rows, seatsPerRow, rowSeats: rowSeats ?? undefined });
  const seats = counts.reduce((a, n) => a + n, 0);
  // Booked = taken by anyone else + seats the admin blocked; free = what is left to pick.
  const bookedOthers = new Set([...taken.filter((s) => !own.has(s)), ...blocked]).size;
  const free = Math.max(0, seats - new Set([...taken, ...blocked]).size);
  // 36px seats, 6px gaps inside a half, a wider aisle between the halves. Each half is as wide as the widest
  // half and its seats are centred in it, so a 12-seat row staggers over a 14-seat row: A1 sits between B1 and B2.
  const widest = Math.max(1, ...counts);
  const halfOf = (n: number) => Math.ceil(n / 2);
  const halfWidth = halfOf(widest) * 36 + (halfOf(widest) - 1) * 6;
  const rowWidth = 2 * halfWidth + AISLE;

  return (
    <div className="space-y-5">
      <div className="overflow-x-auto pb-1">
        <div className="mx-auto w-max min-w-full px-2">
          <div className="mx-auto mb-1 h-3 w-4/5 rounded-b-[100%] bg-gradient-to-b from-primary/40 to-primary/5 shadow-[0_8px_16px_-8px] shadow-primary/40" aria-hidden />
          <p className="mb-5 text-center text-xs font-medium uppercase tracking-widest text-muted-foreground">Screen</p>
          <div className="space-y-3.5">
            {counts.map((n, r) => (
              <div key={r} className="flex items-center justify-center gap-2">
                <span className="w-5 text-right text-xs font-semibold text-muted-foreground">{rowLabel(r)}</span>
                <div className="flex justify-center" style={{ width: rowWidth, gap: AISLE }}>
                  {[0, 1].map((half) => {
                    // Each row splits into two equal halves around a centre aisle (12 -> 6 | 6, 14 -> 7 | 7).
                    const from = half === 0 ? 0 : Math.ceil(n / 2), to = half === 0 ? Math.ceil(n / 2) : n;
                    return (
                      <div key={half} className="flex justify-center gap-1.5" style={{ width: halfWidth }}>
                        {Array.from({ length: to - from }, (_, k) => {
                          const c = from + k;
                          const id = seatLabel(r, c);
                          // A seat the theatre admin blocked is held back: shown red like any booked seat.
                          const isHeld = skip.has(id);
                          const isMine = own.has(id), isBooked = took.has(id) && !isMine, isTaken = isBooked || isHeld, isPick = pick.has(id);
                          const state = isMine ? "yours" : isTaken ? "booked" : isPick ? "selected" : "free";
                          const cls =
                            state === "yours" ? "border-green-600 bg-green-600 text-white"
                            : state === "booked" ? "border-destructive/40 bg-destructive/15 text-destructive backdrop-blur-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]"
                            : state === "selected" ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/30"
                            : "border-border bg-background text-foreground hover:border-primary hover:bg-accent";
                          return (
                            <button
                              key={id}
                              type="button"
                              title={names?.[id] ? `${id} - ${names[id]}` : isHeld ? `${id} - not available` : id}
                              aria-label={`Seat ${id}, ${state === "yours" ? "booked by you" : state === "booked" ? "booked" : state}`}
                              aria-pressed={isPick}
                              disabled={isBooked || isHeld || isMine || !onToggle}
                              onClick={() => onToggle?.(id)}
                              className={`h-9 w-9 shrink-0 rounded-md border text-[11px] font-semibold transition-colors disabled:cursor-not-allowed ${cls}`}
                            >
                              {c + 1}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
                <span className="w-5 text-xs font-semibold text-muted-foreground">{rowLabel(r)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded border border-border bg-background" /> Free ({free})</span>
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded border border-destructive/40 bg-destructive/15" /> Booked ({bookedOthers})</span>
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded bg-green-600" /> Yours ({mine.length})</span>
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded bg-primary" /> Selected ({selected.length})</span>
      </div>
    </div>
  );
}
