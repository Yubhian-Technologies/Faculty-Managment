import type { EventSlot, Registration } from "./registration";

// Slotted events: the registered students are divided into time slots after registration. Pure rules, no I/O.

export const MAX_SLOTS = 50;
const KEY = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
export class SlotError extends Error {}

/** Cleans the slot list a coordinator sends: names, times inside the event, unique ids. Throws a plain message on the first problem. */
export function cleanSlots(raw: unknown, event: { startAt: string; endAt: string }): EventSlot[] {
  if (!Array.isArray(raw)) throw new SlotError("Add at least one slot.");
  if (raw.length > MAX_SLOTS) throw new SlotError(`Add at most ${MAX_SLOTS} slots.`);
  const seen = new Set<string>();
  return raw.map((r, i) => {
    const s = (r ?? {}) as Partial<EventSlot>;
    const id = typeof s.id === "string" ? s.id.trim() : "";
    const name = typeof s.name === "string" ? s.name.trim().replace(/\s+/g, " ") : "";
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id)) throw new SlotError(`Slot ${i + 1} is not valid. Reload and try again.`);
    seen.add(id);
    if (!name) throw new SlotError(`Give slot ${i + 1} a name.`);
    if (name.length > 60) throw new SlotError(`Keep the name of slot ${i + 1} within 60 characters.`);
    if (typeof s.startAt !== "string" || typeof s.endAt !== "string" || !KEY.test(s.startAt) || !KEY.test(s.endAt)) throw new SlotError(`Choose the date and the start and end time of "${name}".`);
    if (s.endAt <= s.startAt) throw new SlotError(`"${name}" must end after it starts.`);
    if (s.startAt < event.startAt || s.endAt > event.endAt) throw new SlotError(`"${name}" must be within the event time.`);
    return { id, name, startAt: s.startAt, endAt: s.endAt };
  });
}

/** How many registered students each slot has (and how many have none yet). */
export function slotCounts(slots: readonly EventSlot[], regs: readonly Pick<Registration, "slotId">[]): { bySlot: Record<string, number>; unassigned: number } {
  const bySlot: Record<string, number> = Object.fromEntries(slots.map((s) => [s.id, 0]));
  let unassigned = 0;
  for (const r of regs) {
    if (r.slotId && r.slotId in bySlot) bySlot[r.slotId]++; else unassigned++;
  }
  return { bySlot, unassigned };
}

export const slotOf = (slots: readonly EventSlot[] | undefined, r: Pick<Registration, "slotId">): EventSlot | null => slots?.find((s) => s.id === r.slotId) ?? null;
