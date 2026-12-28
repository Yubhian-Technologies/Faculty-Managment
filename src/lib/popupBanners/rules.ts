// Pure rules for the pop-up banner, shared by the API, the pop-up and the College Office page.
import { istDateFromParts, istDateKey } from "@/lib/attendance/istTime";
import type { PopupBanner, PopupBannerAudience } from "@/types";

export const POPUP_BANNER_MAX_BYTES = 3 * 1024 * 1024;
export const POPUP_BANNER_IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const AUDIENCE_LABELS: Record<PopupBannerAudience, string> = { ALL: "Everyone", STUDENTS: "Students Only", STAFF: "Staff Only" };

/** 16:9, within 2% (a 1920x1088 export is still fine). */
export function is16by9(width: number, height: number): boolean {
  return width > 0 && height > 0 && Math.abs(width / height / (16 / 9) - 1) <= 0.02;
}

export function isForRole(audience: PopupBannerAudience, role: string): boolean {
  const student = role === "STUDENT" || role === "CLASS_LEADER";
  return audience === "ALL" || (audience === "STUDENTS") === student;
}

/**
 * Whether a banner shows on `today`. A holiday banner follows the holiday's
 * current date (`holidayDateKey`), so a moved holiday moves it and a deleted
 * one stops it.
 */
export function runsOn(banner: Pick<PopupBanner, "active" | "holidayId" | "fromDate" | "toDate">, today: string, holidayDateKey?: string): boolean {
  if (!banner.active) return false;
  if (banner.holidayId) return holidayDateKey === today;
  return banner.fromDate <= today && today <= banner.toDate;
}

/** The coming midnight in India, in epoch ms - when a "seen" flag stops counting. */
export function endOfIstDayMs(now: Date = new Date()): number {
  const [y, m, d] = istDateKey(now).split("-").map(Number);
  return istDateFromParts(y, m, d).getTime() + 24 * 60 * 60 * 1000;
}
