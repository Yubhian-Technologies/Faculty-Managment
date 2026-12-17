import { describe, expect, it } from "vitest";
import { splitCapLifted } from "./splitCap";

const oe = { type: "THEORY", category: "OEC" };
const pe = { type: "THEORY", category: "PEC" };
const core = { type: "THEORY", category: "PCC" };

describe("splitCapLifted", () => {
  it("non-teaching on either side lifts the cap", () => {
    expect(splitCapLifted({ type: "NON_TEACHING" }, [core, core])).toBe(true);
    expect(splitCapLifted(core, [{ type: "NON_TEACHING" }])).toBe(true);
  });
  it("electives share a cell with other electives without limit", () => {
    expect(splitCapLifted(oe, [oe, oe, oe])).toBe(true);
    expect(splitCapLifted(pe, [pe, pe])).toBe(true);
  });
  it("an elective with a core subject keeps the two-subject cap", () => {
    expect(splitCapLifted(oe, [core, core])).toBe(false);
    expect(splitCapLifted(core, [oe, oe])).toBe(false);
    expect(splitCapLifted(core, [core, core])).toBe(false);
  });
});
