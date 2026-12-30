import { describe, expect, it } from "vitest";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { splitBySection } from "./groupAttendance";

const s = (rollNumber: string, sectionName: string) => ({ id: rollNumber, rollNumber, name: rollNumber, sectionId: sectionName, sectionName });

describe("elective batch list order", () => {
  // A batch mixes sections, each with regular (24B01A) and lateral (25B05A) students.
  const batch = [s("25B05A1206", "IT-B"), s("24B01A12B7", "IT-B"), s("24B01A12A5", "IT-A"), s("24B01A12B3", "IT-C"), s("25B05A1201", "IT-C")];

  it("reads in Regd. No order across sections, never restarting at a new section", () => {
    expect(sortStudentsForList([...batch]).map((x) => x.rollNumber))
      .toEqual(["24B01A12A5", "24B01A12B3", "24B01A12B7", "25B05A1201", "25B05A1206"]);
  });

  it("still saves one Regd. No ordered list per section", () => {
    const marks = Object.fromEntries(batch.map((x) => [x.id, "PRESENT" as const]));
    expect(splitBySection(batch, marks).get("IT-B")!.map((e) => e.rollNumber)).toEqual(["24B01A12B7", "25B05A1206"]);
  });
});
