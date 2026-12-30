import { describe, expect, it } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { mayOpenAttachment } from "./fileAccess";
import type { ActingUser } from "./types";

const path = "certificate-attachments/c1/stu1/abc.pdf";
const user = (uid: string, role: string, extra: Partial<ActingUser> = {}) => ({ uid, role, name: uid, collegeId: "c1", heldRoles: [role], ...extra }) as ActingUser;
const open = async (u: ActingUser, file = path) => {
  const db = asFirestore(new FakeFirestore({ latencyMs: 0 }));
  await db.collection("certificateRequests").doc("r1").set({
    requesterUid: "stu1", pendingRecipientUids: ["mentor"], history: [{ byUid: "hod" }],
    attachments: [{ key: "a", label: "A", url: `/api/college/certificates/file?path=${encodeURIComponent(path)}` }],
  });
  return mayOpenAttachment(db.collection("certificateRequests"), file, "stu1", u);
};

describe("certificate attachments", () => {
  it("opens for the uploader, even a file in no request yet", async () => {
    expect(await open(user("stu1", "STUDENT"), "certificate-attachments/c1/stu1/new.pdf")).toBe(true);
  });
  it("opens for the current approver, a past actor, a register role and the College Admin", async () => {
    expect(await open(user("mentor", "PANEL_MEMBER"))).toBe(true);
    expect(await open(user("hod", "HOD"))).toBe(true);
    expect(await open(user("office", "COLLEGE_OFFICE"))).toBe(true);
    expect(await open(user("admin", "PRINCIPAL", { onBehalfAll: true }))).toBe(true);
  });
  it("stays closed to unrelated faculty, another student and a Class Leader", async () => {
    expect(await open(user("other", "PANEL_MEMBER"))).toBe(false);
    expect(await open(user("stu2", "STUDENT"))).toBe(false);
    expect(await open(user("leader", "CLASS_LEADER"))).toBe(false);
  });
  it("stays closed for a file no request holds, whoever asks", async () => {
    expect(await open(user("office", "COLLEGE_OFFICE"), "certificate-attachments/c1/stu1/other.pdf")).toBe(false);
  });
});
