import { describe, expect, it } from "vitest";
import { canMoveTo, feedbackSchema, isOwnScreenshotUrl, needsFeedback, reportInputSchema, statusUpdateSchema } from "./rules";

const ok = { title: "Save button does nothing", url: "/hod/students", description: "I click Save and nothing happens.", screenshotUrl: "https://x/y" };

describe("reportInputSchema", () => {
  it("accepts a complete report", () => expect(reportInputSchema.safeParse(ok).success).toBe(true));
  it("accepts a full address", () => expect(reportInputSchema.safeParse({ ...ok, url: "https://vishnupeople.in/hod" }).success).toBe(true));
  it("rejects a short title, short description, bad address and no screenshot", () => {
    expect(reportInputSchema.safeParse({ ...ok, title: "ab" }).success).toBe(false);
    expect(reportInputSchema.safeParse({ ...ok, description: "short" }).success).toBe(false);
    expect(reportInputSchema.safeParse({ ...ok, url: "not a url" }).success).toBe(false);
    expect(reportInputSchema.safeParse({ ...ok, screenshotUrl: "" }).success).toBe(false);
  });
});

describe("statusUpdateSchema / canMoveTo", () => {
  it("only In Progress or Resolved can be chosen", () => {
    expect(statusUpdateSchema.safeParse({ status: "RESOLVED", remark: "Fixed the Save button." }).success).toBe(true);
    expect(statusUpdateSchema.safeParse({ status: "IN_PROGRESS" }).success).toBe(true);
    expect(statusUpdateSchema.safeParse({ status: "PENDING" }).success).toBe(false);
  });
  it("Resolved needs a reply", () => {
    expect(statusUpdateSchema.safeParse({ status: "RESOLVED" }).success).toBe(false);
    expect(statusUpdateSchema.safeParse({ status: "RESOLVED", remark: "ok" }).success).toBe(false);
  });
  it("never back to Pending, never to the same status", () => {
    expect(canMoveTo("PENDING", "IN_PROGRESS")).toBe(true);
    expect(canMoveTo("IN_PROGRESS", "RESOLVED")).toBe(true);
    expect(canMoveTo("RESOLVED", "IN_PROGRESS")).toBe(true);
    expect(canMoveTo("RESOLVED", "PENDING")).toBe(false);
    expect(canMoveTo("RESOLVED", "RESOLVED")).toBe(false);
  });
});

describe("feedback", () => {
  it("fixed needs a rating; not fixed also needs a comment", () => {
    expect(feedbackSchema.safeParse({ fixed: true, rating: 5 }).success).toBe(true);
    expect(feedbackSchema.safeParse({ fixed: true, rating: 0 }).success).toBe(false);
    expect(feedbackSchema.safeParse({ fixed: true, rating: 6 }).success).toBe(false);
    expect(feedbackSchema.safeParse({ fixed: false, rating: 2 }).success).toBe(false);
    expect(feedbackSchema.safeParse({ fixed: false, rating: 2, comment: "Still blank page." }).success).toBe(true);
  });
  it("asked on every Resolved report with no answer yet", () => {
    expect(needsFeedback({ status: "RESOLVED" })).toBe(true); // also one resolved before feedback existed
    expect(needsFeedback({ status: "IN_PROGRESS" })).toBe(false);
    expect(needsFeedback({ status: "PENDING" })).toBe(false);
    expect(needsFeedback({ status: "RESOLVED", feedback: { fixed: true, rating: 4, at: "" } })).toBe(false);
  });
});

describe("isOwnScreenshotUrl", () => {
  const link = (p: string) => `https://firebasestorage.googleapis.com/v0/b/bkt/o/${encodeURIComponent(p)}?alt=media&token=t`;
  it("accepts the person's own folder only", () => {
    expect(isOwnScreenshotUrl(link("bug-reports/u1/a.png"), "u1")).toBe(true);
    expect(isOwnScreenshotUrl(link("bug-reports/u2/a.png"), "u1")).toBe(false);
    expect(isOwnScreenshotUrl("https://evil.example/o/bug-reports%2Fu1%2Fa.png", "u1")).toBe(false);
  });
});
