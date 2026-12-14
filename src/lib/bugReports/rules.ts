import { z } from "zod";
import type { BugReportStatus } from "./types";

export const SCREENSHOT_PREFIX = "bug-reports/";

/** A screenshot link is accepted only if it points at our own storage under this person's folder. */
export function isOwnScreenshotUrl(url: string, uid: string): boolean {
  try {
    const u = new URL(url);
    if (u.hostname !== "firebasestorage.googleapis.com") return false;
    const path = decodeURIComponent(u.pathname.split("/o/")[1] ?? "");
    return path.startsWith(`${SCREENSHOT_PREFIX}${uid}/`);
  } catch {
    return false;
  }
}

const pageUrl = z.string().trim().min(1, "Enter the page address.").max(500, "The page address is too long.")
  .refine((v) => /^https?:\/\//i.test(v) || v.startsWith("/"), "Enter a full page address or a path starting with /.");

export const reportInputSchema = z.object({
  title: z.string().trim().min(3, "Enter a title of at least 3 characters.").max(120, "The title can have at most 120 characters."),
  url: pageUrl,
  description: z.string().trim().min(10, "Describe the problem in at least 10 characters.").max(3000, "The description can have at most 3000 characters."),
  screenshotUrl: z.string().trim().min(1, "Add a screenshot of the problem.").max(1500),
});
export type ReportInput = z.infer<typeof reportInputSchema>;

export const statusUpdateSchema = z.object({
  status: z.enum(["IN_PROGRESS", "RESOLVED"], { error: "Choose In Progress or Resolved." }),
  remark: z.string().trim().max(1000, "The note can have at most 1000 characters.").optional(),
});

/** A report moves Pending -> In Progress / Resolved, and between those two (a resolved one may be reopened). Never back to Pending. */
export function canMoveTo(from: BugReportStatus, to: BugReportStatus): boolean {
  return from !== to && to !== "PENDING";
}
