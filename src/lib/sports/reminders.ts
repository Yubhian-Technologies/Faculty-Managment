import { toE164 } from "@/lib/whatsapp/rules";
import { parseTimeMinutes } from "@/lib/sports/logic";
import type { SportsEnrollment, SportsSession } from "@/types";

export interface IstClock {
  dateKey: string;
  weekday: number;
  minutesOfDay: number;
}

export interface SportsWhatsappTemplateConfig {
  enabled: boolean;
  template: string;
  templateId?: string;
  channelId?: string;
  languageCode: string;
  variables: string[];
}

export const DEFAULT_SPORTS_WHATSAPP_TEMPLATE: SportsWhatsappTemplateConfig = {
  enabled: true,
  template: "sports_session_reminder",
  languageCode: "en",
  variables: ["studentName", "gameName", "sessionName", "startTime", "endTime", "collegeName"],
};

const cleanVar = (v: unknown): string =>
  String(v ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

/** Returns current IST date YYYY-MM-DD, weekday (0=Sun..6=Sat), and minutes since midnight. */
export function getIstClock(now: Date = new Date()): IstClock {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return {
    dateKey: ist.toISOString().slice(0, 10),
    weekday: ist.getUTCDay(),
    minutesOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

/**
 * Checks whether a session starts within `[minLeadMinutes, maxLeadMinutes]` (default 15..25 minutes,
 * centered at the 20-minute pre-session reminder target) on the given IST weekday.
 */
export function isSessionDueForReminder(
  session: Pick<SportsSession, "isActive" | "daysOfWeek" | "startTime">,
  clock: IstClock,
  minLeadMinutes = 15,
  maxLeadMinutes = 25
): boolean {
  if (!session.isActive) return false;
  if (!Array.isArray(session.daysOfWeek) || !session.daysOfWeek.includes(clock.weekday)) {
    return false;
  }
  const startMinutes = parseTimeMinutes(session.startTime);
  if (startMinutes === null) return false;
  const diff = startMinutes - clock.minutesOfDay;
  return diff >= minLeadMinutes && diff <= maxLeadMinutes;
}

/** Formats WhatsApp template variables for a student's sports session reminder. */
export function buildSportsReminderVariables(
  enrollment: Pick<SportsEnrollment, "studentName" | "rollNumber" | "collegeName">,
  session: Pick<SportsSession, "gameName" | "name" | "startTime" | "endTime">,
  dateKey: string,
  variableOrder: string[]
): string[] {
  const map: Record<string, string> = {
    studentName: cleanVar(enrollment.studentName),
    regdNo: cleanVar(enrollment.rollNumber),
    gameName: cleanVar(session.gameName),
    sessionName: cleanVar(session.name),
    startTime: cleanVar(session.startTime),
    endTime: cleanVar(session.endTime),
    collegeName: cleanVar(enrollment.collegeName),
    date: cleanVar(dateKey),
  };
  return variableOrder.map((key) => map[key] ?? "");
}

/** Normalizes the student's own mobile number to E.164 (`+91XXXXXXXXXX`) or null. */
export function resolveStudentReminderPhone(enrollment: Pick<SportsEnrollment, "mobileNo">): string | null {
  return toE164(enrollment.mobileNo);
}

