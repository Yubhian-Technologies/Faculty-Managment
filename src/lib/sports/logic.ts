import type { SportsApprovalStatus, SportsBudgetStatus, SportsEventBudget, SportsSession } from "@/types";

export const VALID_DAYS_OF_WEEK = [0, 1, 2, 3, 4, 5, 6] as const;
const TIME_24H = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalizes a student registration number (roll number) for exact matching. */
export function normalizeRegdNo(raw: unknown): string {
  return String(raw ?? "").trim().toUpperCase();
}

/** Validates an exact registration number query. Rejects blank or wildcard strings. */
export function validateExactRegdNoQuery(raw: unknown): { ok: true; regdNo: string } | { ok: false; error: string } {
  const regdNo = normalizeRegdNo(raw);
  if (!regdNo || regdNo.length < 3) {
    return { ok: false, error: "Enter the full student registration number (at least 3 characters)." };
  }
  if (/[*%?]/.test(regdNo)) {
    return { ok: false, error: "Wildcards are not allowed; enter the exact registration number." };
  }
  return { ok: true, regdNo };
}

/** Parses HH:MM (24h) into minutes since midnight, or null if invalid. */
export function parseTimeMinutes(hhmm: string): number | null {
  const m = TIME_24H.exec(String(hhmm ?? "").trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Validates session start/end times and days of week. */
export function validateSessionInput(input: {
  name?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  daysOfWeek?: unknown;
}):
  | { ok: true; name: string; startTime: string; endTime: string; daysOfWeek: number[] }
  | { ok: false; error: string } {
  const name = String(input.name ?? "").trim();
  const startTime = String(input.startTime ?? "").trim();
  const endTime = String(input.endTime ?? "").trim();
  if (!name) return { ok: false, error: "Session name (e.g. Morning, Evening) is required." };
  const startMin = parseTimeMinutes(startTime);
  const endMin = parseTimeMinutes(endTime);
  if (startMin === null || endMin === null) {
    return { ok: false, error: "Start time and end time must be in 24-hour HH:MM format." };
  }
  if (endMin <= startMin) {
    return { ok: false, error: "End time must be after start time." };
  }
  const rawDays = Array.isArray(input.daysOfWeek) ? input.daysOfWeek : [1, 2, 3, 4, 5, 6];
  const daysOfWeek = Array.from(
    new Set(rawDays.map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);
  if (daysOfWeek.length === 0) {
    return { ok: false, error: "Select at least one day of the week for the session." };
  }
  return { ok: true, name, startTime, endTime, daysOfWeek };
}

/** Builds and validates the required 2-row budget (`studentsAffording` and `collegeAffording`). */
export function buildSportsEventBudget(input: {
  studentsAffording?: { amount?: unknown; remarks?: unknown };
  collegeAffording?: { amount?: unknown; remarks?: unknown };
}): { ok: true; budget: SportsEventBudget } | { ok: false; error: string } {
  const sAmt = Number(input?.studentsAffording?.amount ?? 0);
  const cAmt = Number(input?.collegeAffording?.amount ?? 0);
  if (!Number.isFinite(sAmt) || sAmt < 0 || !Number.isFinite(cAmt) || cAmt < 0) {
    return { ok: false, error: "Budget amounts for Students Affording and College Affording must be non-negative numbers." };
  }
  const sRounded = Math.round(sAmt * 100) / 100;
  const cRounded = Math.round(cAmt * 100) / 100;
  const sRemarks = String(input?.studentsAffording?.remarks ?? "").trim();
  const cRemarks = String(input?.collegeAffording?.remarks ?? "").trim();
  return {
    ok: true,
    budget: {
      studentsAffording: { amount: sRounded, ...(sRemarks ? { remarks: sRemarks } : {}) },
      collegeAffording: { amount: cRounded, ...(cRemarks ? { remarks: cRemarks } : {}) },
      totalAmount: Math.round((sRounded + cRounded) * 100) / 100,
    },
  };
}

/** Enumerates YYYY-MM-DD dates from `fromDate` to `toDate` inclusive (capped at 60 days). */
export function expandEventDates(fromDate: string, toDate: string): { ok: true; dates: string[] } | { ok: false; error: string } {
  if (!ISO_DATE.test(fromDate) || !ISO_DATE.test(toDate)) {
    return { ok: false, error: "Event dates must be in YYYY-MM-DD format." };
  }
  if (toDate < fromDate) {
    return { ok: false, error: "To Date cannot be before From Date." };
  }
  const dates: string[] = [];
  const cur = new Date(`${fromDate}T00:00:00Z`);
  const end = new Date(`${toDate}T00:00:00Z`);
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    if (dates.length > 60) {
      return { ok: false, error: "Event duration cannot exceed 60 days." };
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return { ok: true, dates };
}

/** Pure transition check for a participant approval step (VP -> Class Teacher). */
export function nextParticipantStatus(params: {
  currentStatus: SportsApprovalStatus;
  actor: "VP" | "CLASS_TEACHER";
  decision: "APPROVED" | "REJECTED";
}): { ok: true; nextStatus: SportsApprovalStatus } | { ok: false; error: string } {
  const { currentStatus, actor, decision } = params;
  if (actor === "VP") {
    if (currentStatus !== "PENDING_VP") {
      return { ok: false, error: "Only requests waiting for Vice Principal approval can be decided by Vice Principal." };
    }
    return { ok: true, nextStatus: decision === "APPROVED" ? "PENDING_CLASS_TEACHER" : "REJECTED" };
  }
  if (currentStatus !== "PENDING_CLASS_TEACHER") {
    return { ok: false, error: "Vice Principal must approve this request before the Class Teacher can act on it." };
  }
  return { ok: true, nextStatus: decision === "APPROVED" ? "APPROVED" : "REJECTED" };
}

/** Pure transition check for an event budget approval (Vice Principal only). */
export function nextBudgetStatus(params: {
  currentStatus: SportsBudgetStatus;
  decision: "APPROVED" | "REJECTED";
}): { ok: true; nextStatus: SportsBudgetStatus } | { ok: false; error: string } {
  if (params.currentStatus !== "PENDING_VP") {
    return { ok: false, error: "This event budget has already been decided." };
  }
  return { ok: true, nextStatus: params.decision };
}

const formatMinutesHHMM = (mins: number): string => {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, mins));
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}:${m}`;
};

export interface SportsAttendanceWindow {
  isOpen: boolean;
  opensAt: string;
  closesAt: string;
  reason?: string;
}

/**
 * Checks whether attendance marking for `session` on `targetDate` (`YYYY-MM-DD`) is currently open
 * in IST (`15` minutes before `startTime` until `60` minutes after `endTime`, on today's scheduled weekday).
 */
export function getSportsSessionAttendanceWindow(
  session: Pick<SportsSession, "name" | "startTime" | "endTime" | "daysOfWeek" | "isActive">,
  targetDate: string,
  now: Date = new Date()
): SportsAttendanceWindow {
  const startMin = parseTimeMinutes(session.startTime);
  const endMin = parseTimeMinutes(session.endTime);
  if (startMin === null || endMin === null) {
    return { isOpen: false, opensAt: "", closesAt: "", reason: "Session timing is invalid." };
  }

  const openMin = Math.max(0, startMin - 15);
  const closeMin = Math.min(24 * 60 - 1, endMin + 60);
  const opensAt = formatMinutesHHMM(openMin);
  const closesAt = formatMinutesHHMM(closeMin);

  if (!session.isActive) {
    return { isOpen: false, opensAt, closesAt, reason: `${session.name} session is currently paused.` };
  }

  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const todayKey = istNow.toISOString().slice(0, 10);
  const nowMin = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();

  if (targetDate > todayKey) {
    return {
      isOpen: false,
      opensAt,
      closesAt,
      reason: `Attendance for future date ${targetDate} cannot be marked yet.`,
    };
  }
  if (targetDate < todayKey) {
    return {
      isOpen: false,
      opensAt,
      closesAt,
      reason: `Attendance for past date ${targetDate} is closed (view only).`,
    };
  }

  const targetWeekday = new Date(`${targetDate}T00:00:00Z`).getUTCDay();
  if (!Array.isArray(session.daysOfWeek) || !session.daysOfWeek.includes(targetWeekday)) {
    return {
      isOpen: false,
      opensAt,
      closesAt,
      reason: `${session.name} session is not scheduled for today.`,
    };
  }

  if (nowMin < openMin) {
    return {
      isOpen: false,
      opensAt,
      closesAt,
      reason: `${session.name} (${session.startTime}–${session.endTime}) attendance has not opened yet. It opens at ${opensAt}.`,
    };
  }
  if (nowMin > closeMin) {
    return {
      isOpen: false,
      opensAt,
      closesAt,
      reason: `${session.name} (${session.startTime}–${session.endTime}) attendance is closed for today (open window was ${opensAt}–${closesAt}).`,
    };
  }

  return { isOpen: true, opensAt, closesAt };
}

/**
 * Picks the currently open active session first, else the next upcoming active session today,
 * else the closest active session by current IST time.
 */
export function pickDefaultSportsSessionId(
  sessions: readonly Pick<SportsSession, "id" | "name" | "startTime" | "endTime" | "daysOfWeek" | "isActive">[],
  now: Date = new Date()
): string {
  const active = sessions.filter((s) => s.isActive);
  if (active.length === 0) return "";

  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const todayKey = istNow.toISOString().slice(0, 10);
  const nowMin = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();

  const openNow = active.find((s) => getSportsSessionAttendanceWindow(s, todayKey, now).isOpen);
  if (openNow) return openNow.id;

  const weekday = istNow.getUTCDay();
  const upcomingToday = active
    .filter((s) => Array.isArray(s.daysOfWeek) && s.daysOfWeek.includes(weekday))
    .map((s) => ({ s, startMin: parseTimeMinutes(s.startTime) ?? 0 }))
    .filter((x) => x.startMin >= nowMin)
    .sort((a, b) => a.startMin - b.startMin);
  if (upcomingToday.length > 0) return upcomingToday[0].s.id;

  const closest = [...active].sort((a, b) => {
    const da = Math.abs((parseTimeMinutes(a.startTime) ?? 0) - nowMin);
    const db = Math.abs((parseTimeMinutes(b.startTime) ?? 0) - nowMin);
    return da - db;
  });
  return closest[0].id;
}


