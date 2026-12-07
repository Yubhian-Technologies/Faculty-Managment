"use client";

import { rowLabel, seatLabel } from "@/lib/theatre/rules";

interface Props {
  rows: number;
  seatsPerRow: number;
  blocked: string[];
  taken?: string[];
  mine?: string[];
  selected?: string[];
  onToggle?: (seatId: string) => void;
  /** admin view: show who sits where */
  names?: Record<string, string>;
}

// Every seat is a button: free (white), taken (grey), mine (green), picked now (blue), blocked (hidden gap).
export function SeatMap({ rows, seatsPerRow, blocked, taken = [], mine = [], selected = [], onToggle, names }: Props) {
  const skip = new Set(blocked), took = new Set(taken), own = new Set(mine), pick = new Set(selected);
  return (
    <div className="overflow-x-auto">
      <div className="mx-auto mb-4 h-2 w-3/4 rounded-full bg-muted-foreground/30" aria-label="Screen" />
      <p className="mb-3 text-center text-xs text-muted-foreground">Screen this side</p>
      <div className="mx-auto w-max space-y-1.5">
        {Array.from({ length: rows }, (_, r) => (
          <div key={r} className="flex items-center gap-1.5">
            <span className="w-5 text-xs text-muted-foreground">{rowLabel(r)}</span>
            {Array.from({ length: seatsPerRow }, (_, c) => {
              const id = seatLabel(r, c);
              if (skip.has(id)) return <span key={id} className="h-8 w-8" />;
              const isMine = own.has(id), isTaken = took.has(id) && !isMine, isPick = pick.has(id);
              const cls = isMine ? "bg-green-600 text-white" : isTaken ? "bg-muted text-muted-foreground cursor-not-allowed" : isPick ? "bg-blue-600 text-white" : "border bg-background hover:bg-accent";
              return (
                <button
                  key={id}
                  type="button"
                  title={names?.[id] ? `${id} - ${names[id]}` : id}
                  aria-label={`Seat ${id}${isMine ? ", yours" : isTaken ? ", taken" : isPick ? ", selected" : ", free"}`}
                  aria-pressed={isPick}
                  disabled={isTaken || isMine || !onToggle}
                  onClick={() => onToggle?.(id)}
                  className={`h-8 w-8 rounded-md text-[10px] font-medium ${cls}`}
                >
                  {c + 1}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><i className="h-3 w-3 rounded border" /> Free</span>
        <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-muted" /> Taken</span>
        <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-blue-600" /> Selected</span>
        <span className="flex items-center gap-1"><i className="h-3 w-3 rounded bg-green-600" /> Yours</span>
      </div>
    </div>
  );
}
