import type { StudentAttendanceEntry } from "@/types";

// The tag a marking screen shows on a locked period (no switch): a gate pass, a Functional Unit's permission, or a college event.
export interface LockTag { text: string; title: string; aria: string }

export function lockTagOf(e: Pick<StudentAttendanceEntry, "locked" | "lockLabel" | "status">): LockTag {
  if (e.locked === "UNIT") {
    const unit = e.lockLabel ? ` (${e.lockLabel})` : "";
    const present = e.status === "PRESENT";
    return {
      text: `Unit Permission${unit}`,
      title: present
        ? "Working at the unit: the unit marked them present, so this period counts as attended. It can't be changed here."
        : "Working at the unit: counted absent until the unit takes attendance and marks them present. It can't be changed here.",
      aria: `unit permission${unit}, ${present ? "present" : "absent"} (locked)`,
    };
  }
  if (e.locked === "EVENT") {
    const event = e.lockLabel ? ` (${e.lockLabel})` : "";
    const present = e.status === "PRESENT";
    return {
      text: `Event Permission${event}`,
      title: present
        ? "At a college event: the event's coordinators marked them present, so this period counts as attended. It can't be changed here."
        : "At a college event: counted absent until the event's coordinators mark them present. It can't be changed here.",
      aria: `event permission${event}, ${present ? "present" : "absent"} (locked)`,
    };
  }
  if (e.locked === "GATE_PASS" && e.lockLabel) {
    return {
      text: `Gate Pass (leaves ${e.lockLabel})`,
      title: `The student requested a gate pass and leaves at ${e.lockLabel}: this period is recorded as absent and can't be changed`,
      aria: `gate pass, leaves ${e.lockLabel} (locked)`,
    };
  }
  return {
    text: "Approved Exit",
    title: "An approved exit (gate pass): this period is recorded as absent and can't be changed",
    aria: "approved exit (locked)",
  };
}
