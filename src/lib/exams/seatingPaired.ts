import type { SeatingRoomAllocation, SeatingStudent } from "@/types/examSeating";

// Paired seating (pure): each seat position of a bench has its own stream of
// students - e.g. seat A: CSE, seat B: Civil then Mech. Rooms are filled in the
// order given, bench by bench; each bench takes the next student of every seat's
// stream. When a stream runs out its seat stays empty (the others go on one per
// bench), so two students of one group never share a bench.
// A new branch starts in a new room: when a seat's branch (`group`) ends partway
// through a room, that seat stays empty for the rest of the room and the next
// branch of the stream starts at bench 1 of the next room - one room never holds
// two branches in one seat. Sections of one branch follow each other, unless
// `sectionBreaks` is on: then each section starts in a new room the same way.
// A room with fewer seats per bench than there are streams takes the first streams
// that still have students (a one-seat room after Seat A has finished takes Seat B),
// and when a seat's branch / section ends there, the rest of that seat goes to a stream
// not yet in the room (another branch), never to the next section of the same stream.
// Students the rooms can't hold come back as `unplaced`.

export const SEAT_LETTERS = "ABC";

export interface PairedRoom { roomId: string; name: string; block: string; floor: number; benches: number; perBench: number; columns?: number }

export interface PairedOptions {
  /** Each SECTION starts in a new room too (not only each branch): a seat holds one section per room. */
  sectionBreaks?: boolean;
}

export function allocatePaired(rooms: PairedRoom[], streams: SeatingStudent[][], options: PairedOptions = {}): { rooms: SeatingRoomAllocation[]; unplaced: SeatingStudent[] } {
  const next = streams.map(() => 0);
  // What may not change within one seat of one room: the branch, or with section breaks the branch + section.
  const unitOf = (st: SeatingStudent | undefined) => (st ? (options.sectionBreaks ? `${st.group ?? ""}|${st.sectionId}` : st.group) : undefined);
  const out = rooms.map((r): SeatingRoomAllocation => {
    const students: SeatingStudent[] = [];
    // Which stream sits in each seat of this room. A room with a seat for every stream keeps them in place (seat A =
    // stream A ...); a room with fewer seats (e.g. one student per bench) takes the first streams that still have
    // students, so a finished Seat A lets Seat B's branch use it instead of leaving the room empty.
    const seatStreams = r.perBench >= streams.length
      ? streams.map((_, s) => s)
      : streams.map((_, s) => s).filter((s) => next[s] < streams[s].length).slice(0, r.perBench);
    // The unit (branch, or branch + section) each seat is on: only that unit sits in this seat of this room.
    const unitOfSeat = seatStreams.map((s) => unitOf(streams[s][next[s]]));
    const fits = (seat: number) => { const s = seatStreams[seat]; return next[s] < streams[s].length && unitOf(streams[s][next[s]]) === unitOfSeat[seat]; };
    // A room with fewer seats than streams: when a seat's unit ends, the seat goes on with a stream not yet in this
    // room (another branch - e.g. B-210A: CSE-C 17, then CSBS 13), never with the next section of the same stream.
    const used = new Set(seatStreams);
    const switchSeat = (seat: number) => {
      if (r.perBench >= streams.length) return;
      const s = streams.findIndex((list, i) => !used.has(i) && next[i] < list.length);
      if (s < 0) return;
      used.add(s);
      seatStreams[seat] = s;
      unitOfSeat[seat] = unitOf(streams[s][next[s]]);
    };
    for (let bench = 1; bench <= r.benches; bench++) {
      seatStreams.forEach((_, seat) => { if (!fits(seat)) switchSeat(seat); });
      if (!seatStreams.some((_, seat) => fits(seat))) break;
      seatStreams.forEach((s, seat) => {
        if (!fits(seat)) return;
        students.push({ ...streams[s][next[s]++], bench, layer: seat + 1 });
      });
    }
    return { roomId: r.roomId, name: r.name, block: r.block, floor: r.floor, capacity: r.benches * r.perBench, benches: r.benches, perBench: r.perBench, ...(r.columns ? { columns: r.columns } : {}), students };
  });
  return { rooms: out, unplaced: streams.flatMap((list, s) => list.slice(next[s])) };
}

/**
 * How many students the rooms (in fill order) would leave without a seat, from branch counts only - the build
 * screen's check before building. `streams` = per seat, the branches in order with their student counts.
 */
export function pairedUnplacedCount(rooms: Pick<PairedRoom, "benches" | "perBench">[], streams: { group: string; count: number }[][]): number {
  const lists = streams.map((branches) => branches.flatMap((b) => Array.from({ length: b.count }, (_, i): SeatingStudent => ({ id: `${b.group}#${i}`, rollNumber: "", name: "", sectionId: "", sectionLabel: "", group: b.group }))));
  return allocatePaired(rooms.map((r, i) => ({ roomId: String(i), name: "", block: "", floor: 0, benches: r.benches, perBench: r.perBench })), lists).unplaced.length;
}

/** A paired room is valid when every seat is a real bench + seat, used once, and no bench holds two of one group. */
export function validatePairedRoom(room: SeatingRoomAllocation): string | null {
  const benches = room.benches ?? room.capacity;
  const perBench = room.perBench ?? 1;
  const taken = new Set<string>();
  const groupsOnBench = new Map<number, Set<string>>();
  for (const s of room.students) {
    const bench = s.bench ?? 0, seat = s.layer ?? 0;
    if (bench < 1 || bench > benches || seat < 1 || seat > perBench) return `Room ${room.name}: ${s.rollNumber} has no valid bench / seat`;
    const key = `${bench}|${seat}`;
    if (taken.has(key)) return `Room ${room.name}: bench ${bench}${SEAT_LETTERS[seat - 1]} has two students`;
    taken.add(key);
    const g = groupsOnBench.get(bench) ?? new Set<string>();
    if (s.group && g.has(s.group)) return `Room ${room.name}: bench ${bench} has two students of ${s.group}`;
    if (s.group) g.add(s.group);
    groupsOnBench.set(bench, g);
  }
  return null;
}

/** Benches still needed for streams of these sizes in rooms of this many benches each (the longest stream decides). */
export function benchesNeeded(streamSizes: number[]): number {
  return Math.max(0, ...streamSizes);
}
