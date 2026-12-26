// "Unit Covered": the syllabus unit(s) a class session worked on, picked on Mark Attendance beside the Record of the
// Class Work. Saved on the session as `unitsCovered` ({ no, title } - the title as it was then, so a later syllabus
// edit never changes what an old class says). Optional everywhere: a session marked before this existed has none, and
// nothing reads a missing value as an error.

export interface UnitCovered {
  no: number;
  title: string;
}

const MAX_UNITS = 10;

/** The units named in a request body: undefined = not sent (leave the session as it is), an error text = refuse. */
export function cleanUnitsCovered(raw: unknown): { value?: UnitCovered[]; error?: string } {
  if (raw === undefined || raw === null) return {};
  if (!Array.isArray(raw)) return { error: "Unit Covered must be a list of units." };
  if (raw.length > MAX_UNITS) return { error: `Pick at most ${MAX_UNITS} units.` };
  const seen = new Set<number>();
  const value: UnitCovered[] = [];
  for (const u of raw as Partial<UnitCovered>[]) {
    const no = Number(u?.no);
    if (!Number.isInteger(no) || no < 1 || no > 99) return { error: "Unit Covered has a unit that is not valid." };
    if (seen.has(no)) continue;
    seen.add(no);
    value.push({ no, title: String(u?.title ?? "").trim().slice(0, 200) });
  }
  return { value: value.sort((a, b) => a.no - b.no) };
}

/** "Unit 1, Unit 3" - for a register or a line under the topic. */
export function unitsLabel(units: readonly UnitCovered[] | null | undefined): string {
  return (units ?? []).map((u) => `Unit ${u.no}`).join(", ");
}
