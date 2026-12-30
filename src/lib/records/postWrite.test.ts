import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));
vi.mock("@/lib/students/sectionCounts", () => ({ invalidateSectionCountCache: vi.fn(async (c: string) => { calls.push(`lists ${c}`); }) }));
vi.mock("@/lib/gatePasses/keepCurrent", () => ({
  syncGatePasses: vi.fn(async () => { calls.push("passes all"); }),
  syncGatePassesOfStudents: vi.fn(async (_db: unknown, _c: string, ids: string[]) => { calls.push(`passes ${ids.join()}`); }),
}));
vi.mock("@/lib/functionalUnits/endMembership", () => ({
  endMemberships: vi.fn(async (_db: unknown, _c: string, keys: string[]) => { calls.push(`left ${keys.join()}`); }),
}));
vi.mock("@/lib/faculty/displayNameDirectory", () => ({ expireDisplayNames: vi.fn(() => { calls.push("names"); }) }));

import { syncGatePassesOfStudents } from "@/lib/gatePasses/keepCurrent";
import { afterFacultyWrite, StudentPostWrite } from "./postWrite";

const by = { uid: "u", name: "N" };

describe("post-write follow-up", () => {
  beforeEach(() => { calls.length = 0; });

  it("does nothing when nothing was noted", async () => {
    await new StudentPostWrite().run();
    expect(calls).toEqual([]);
  });

  it("clears lists first, then gate passes, then memberships, each once", async () => {
    const effects = new StudentPostWrite();
    effects.leftCollege("c", ["s1"], by, "GRADUATED");
    effects.gatePasses("c", ["s1"]);
    effects.gatePasses("c", ["s2", "s1"]);
    effects.listsChanged("c");
    effects.listsChanged("c");
    await effects.run();
    await effects.run();
    expect(calls).toEqual(["lists c", "passes s1,s2", "left S_s1"]);
  });

  it("a college-wide gate pass sync covers named students", async () => {
    const effects = new StudentPostWrite();
    effects.gatePasses("c", ["s1"]);
    effects.gatePasses("c", "all");
    effects.gatePasses("c", ["s2"]);
    await effects.run();
    expect(calls).toEqual(["passes all"]);
  });

  it("a failed step does not stop the others or fail the request", async () => {
    vi.mocked(syncGatePassesOfStudents).mockRejectedValueOnce(new Error("down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const effects = new StudentPostWrite();
    effects.gatePasses("c", ["s1"]);
    effects.leftCollege("c", ["s1"], by, "DISCONTINUED");
    await expect(effects.run()).resolves.toBeUndefined();
    expect(calls).toEqual(["left S_s1"]);
    log.mockRestore();
  });

  it("faculty: display names, and memberships only for someone leaving", async () => {
    await afterFacultyWrite("c");
    await afterFacultyWrite("c", { db: {} as never, uids: ["f1"], by, reason: "RETIRED" });
    expect(calls).toEqual(["names", "names", "left f1"]);
  });
});
