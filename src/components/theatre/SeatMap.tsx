"use client";

import { rowLabel, rowSeatCounts, seatLabel } from "@/lib/theatre/rules";

const AISLE = 120;

interface Props {
  rows: number;
  seatsPerRow: number;
  /** Seats in each row, A first. Absent = every row has `seatsPerRow`. */
  rowSeats?: number[] | null;
  blocked: string[];
  /** Seats booked by anyone (the student's own are also listed in `mine`). */
  taken?: string[];
  mine?: string[];
  /** Seats other students have picked and are about to lock: shown orange, not selectable. */
  heldByOthers?: string[];
  /** The student already has as many seats picked as allowed: the rest show a "blocked" cursor. */
  atLimit?: boolean;
  selected?: string[];
  onToggle?: (seatId: string) => void;
  /** admin view: show who sits where */
  names?: Record<string, string>;
}

// Row A is nearest the screen. Free = colourless, booked by someone else = red,
// booked by this student = green, being picked right now = blue. Shorter rows are centred.
export function SeatMap({ rows, seatsPerRow, rowSeats, blocked, taken = [], mine = [], heldByOthers = [], atLimit = false, selected = [], onToggle, names }: Props) {
  const skip = new Set(blocked), took = new Set(taken), own = new Set(mine), pick = new Set(selected), picking = new Set(heldByOthers);
  const counts = rowSeatCounts({ rows, seatsPerRow, rowSeats: rowSeats ?? undefined });
  const seats = counts.reduce((a, n) => a + n, 0);
  // Booked = taken by anyone else + seats the admin blocked; free = what is left to pick.
  const bookedOthers = new Set([...taken.filter((s) => !own.has(s)), ...blocked]).size;
  const free = Math.max(0, seats - new Set([...taken, ...blocked, ...heldByOthers]).size);
  const beingBooked = heldByOthers.filter((h) => !took.has(h) && !skip.has(h) && !pick.has(h)).length;
  // 36px seats, 6px gaps inside a half, a wide aisle between the halves. Every row is the same width: the first seat of
  // each row sits at the left end and the last at the right end (a shorter row spaces its seats a little wider), so both
  // edges and the aisle form straight lines.
  const widest = Math.max(1, ...counts);
  const halfOf = (n: number) => Math.ceil(n / 2);
  const halfWidth = halfOf(widest) * 36 + (halfOf(widest) - 1) * 6;
  const rowWidth = 2 * halfWidth + AISLE;

  return (
    <div className="space-y-5">
      <div className="overflow-x-auto pb-1">
        <div className="mx-auto w-max min-w-full px-2 pl-16">
          {/* The rows' width plus the row letters either side (28px each); the exit hangs off the left-hand wall at row A. */}
          <div className="relative mx-auto" style={{ width: rowWidth + 56 }}>
          {/* The screen is exactly as wide as the seats, edge to edge. */}
          <div className="mx-7 mb-1 h-3 rounded-b-[100%] bg-gradient-to-b from-primary/40 to-primary/5 shadow-[0_8px_16px_-8px] shadow-primary/40" aria-hidden />
          <p className="mb-5 text-center text-xs font-medium uppercase tracking-widest text-muted-foreground">Screen</p>
          <div className="relative space-y-3.5">
            {counts.map((n, r) => (
              <div key={r} className="flex items-center justify-center gap-2">
                <span className="w-5 text-right text-xs font-semibold text-muted-foreground">{rowLabel(r)}</span>
                <div className="flex justify-between" style={{ width: rowWidth }}>
                  {[0, 1].map((half) => {
                    // Each row splits into two equal halves around a centre aisle (12 -> 6 | 6, 14 -> 7 | 7).
                    const from = half === 0 ? 0 : Math.ceil(n / 2), to = half === 0 ? Math.ceil(n / 2) : n;
                    return (
                      <div key={half} className={`flex ${n === widest ? "gap-1.5" : "justify-between"}`} style={{ width: halfWidth }}>
                        {Array.from({ length: to - from }, (_, k) => {
                          const c = from + k;
                          const id = seatLabel(r, c);
                          // A seat the theatre admin blocked is held back: shown red like any booked seat.
                          const isHeld = skip.has(id);
                          const isMine = own.has(id), isBooked = took.has(id) && !isMine, isTaken = isBooked || isHeld, isPick = pick.has(id);
                          const isPicking = picking.has(id) && !isTaken && !isMine && !isPick;
                          const state = isMine ? "yours" : isTaken ? "booked" : isPicking ? "picking" : isPick ? "selected" : "free";
                          const cls =
                            state === "yours" ? "border-green-600 bg-green-600 text-white"
                            : state === "booked" ? "border-destructive/40 bg-destructive/15 text-destructive backdrop-blur-sm shadow-[inset_0_1px_0_rgba(255,255,255,0.7)]"
                            : state === "picking" ? "border-orange-400 bg-orange-100 text-orange-700"
                            : state === "selected" ? "border-primary bg-primary text-primary-foreground ring-2 ring-primary/30"
                            : atLimit ? "border-border bg-background text-foreground"
                            : "border-border bg-background text-foreground hover:border-primary hover:bg-accent";
                          return (
                            <button
                              key={id}
                              type="button"
                              title={names?.[id] ? `${id} - ${names[id]}` : isHeld ? `${id} - not available` : state === "picking" ? `${id} - being booked by another student` : state === "free" && atLimit ? `${id} - you have selected the most seats allowed` : id}
                              aria-label={`Seat ${id}, ${state === "yours" ? "booked by you" : state === "booked" ? "booked" : state === "picking" ? "being booked by another student" : state}`}
                              aria-pressed={isPick}
                              disabled={isBooked || isHeld || isMine || isPicking || !onToggle}
                              onClick={() => onToggle?.(id)}
                              className={`h-9 w-9 shrink-0 rounded-md border text-[11px] font-semibold transition-colors disabled:cursor-not-allowed ${state === "free" && atLimit ? "cursor-not-allowed" : ""} ${cls}`}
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
          {/* Exit: a door in the left side wall beside row A, at right angles to the screen. */}
          <div className="pointer-events-none absolute right-full top-0 mr-2 flex h-9 items-center gap-1.5" aria-label="Exit door, beside row A">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Exit</span>
            <span className="h-9 w-1.5 rounded-sm bg-foreground/70" aria-hidden />
          </div>
          </div>
          </div>
          {/* Entry: a door in the back wall, below the last row and centred on the aisle, facing the screen. */}
          <div className="mx-auto mt-5 flex flex-col items-center gap-1" aria-label="Entry door, at the back, opposite the screen">
            <span className="h-1.5 rounded-sm bg-foreground/70" style={{ width: AISLE }} aria-hidden />
            <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Entry</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded border border-border bg-background" /> Free ({free})</span>
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded border border-destructive/40 bg-destructive/15" /> Booked ({bookedOthers})</span>
        {heldByOthers.length > 0 || onToggle ? <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded border border-orange-400 bg-orange-100" /> Being Booked ({beingBooked})</span> : null}
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded bg-green-600" /> Yours ({mine.length})</span>
        <span className="flex items-center gap-1.5"><i className="h-3.5 w-3.5 rounded bg-primary" /> Selected ({selected.length})</span>
      </div>
    </div>
  );
}
