import { describe, expect, it } from "vitest";
import type { TrainingEntry } from "@/types";
import { summarizeTraining, sortTrainingLatestFirst, trainingEntryYear } from "./trainingSummary";

const e = (p: Partial<TrainingEntry>): TrainingEntry => ({ type: "FDP", titleOfTheProgram: "t", nameOfTheFacultyCoordinator: "", ...p });

describe("summarizeTraining", () => {
  it("lists no type at all for an empty list", () => {
    const s = summarizeTraining(undefined);
    expect(s.total).toBe(0);
    expect(s.byType).toEqual([]);
    expect(s.byYear).toEqual([]);
  });

  it("lists only the types that have entries: core four first, then the rest by count", () => {
    const s = summarizeTraining([e({ type: "WEBINAR" }), e({ type: "ERP" }), e({ type: "ERP" }), e({ type: "MOOC" })]);
    expect(s.byType.map((r) => [r.type, r.total])).toEqual([["MOOC", 1], ["ERP", 2], ["WEBINAR", 1]]);
  });

  it("counts types, roles, level, mode, certificates, days and years", () => {
    const s = summarizeTraining([
      e({ type: "FDP", participatedOrConducted: "PARTICIPATED", nationalInternational: "NATIONAL", modeOfTheProgram: "OFFLINE", fromDate: "2026-06-30", duration: 5, certificateUrl: "u" }),
      e({ type: "FDP", participatedOrConducted: "CONDUCTED", nationalInternational: "INTERNATIONAL", modeOfTheProgram: "ONLINE", fromDate: "2025-09-15", duration: 12 }),
      e({ type: "WORKSHOP", participatedOrConducted: "PARTICIPATED", modeOfTheProgram: "HYBRID", fromDate: "2026-10-08", duration: 1, certificateUrl: "u" }),
      e({ type: "MOOC", numberOfWeeks: 12, duration: 84, year: 2024 }),
      e({ type: "SEMINAR", participatedOrConducted: "PARTICIPATED" }),
    ]);
    expect(s.total).toBe(5);
    expect(s.byType.map((r) => [r.type, r.total, r.participated, r.conducted])).toEqual([
      ["FDP", 2, 1, 1], ["WORKSHOP", 1, 1, 0], ["MOOC", 1, 0, 0], ["SEMINAR", 1, 1, 0],
    ]);
    expect([s.participated, s.conducted]).toEqual([3, 1]);
    expect([s.national, s.international]).toEqual([1, 1]);
    expect([s.online, s.offline, s.hybrid]).toEqual([1, 1, 1]);
    expect([s.withCertificate, s.withoutCertificate]).toEqual([2, 3]);
    expect(s.totalDays).toBe(18); // the MOOC's weeks-based figure is not days
    expect(s.byYear).toEqual([{ year: 2026, count: 2 }, { year: 2025, count: 1 }, { year: 2024, count: 1 }]);
    expect(s.noYear).toBe(1);
  });

  it("every type's total adds up to the overall total", () => {
    const list = [e({}), e({ type: "OTHER" }), e({ type: "ERP" }), e({ type: "ERP" })];
    const s = summarizeTraining(list);
    expect(s.byType.reduce((n, r) => n + r.total, 0)).toBe(list.length);
  });
});

describe("trainingEntryYear / sortTrainingLatestFirst", () => {
  it("reads the From Date, else the legacy year", () => {
    expect(trainingEntryYear({ fromDate: "2026-06-30" })).toBe(2026);
    expect(trainingEntryYear({ year: 2019 })).toBe(2019);
    expect(trainingEntryYear({})).toBeUndefined();
  });

  it("sorts newest first, undated last, ties keep their order", () => {
    const a = e({ titleOfTheProgram: "a", fromDate: "2025-09-15" });
    const b = e({ titleOfTheProgram: "b", fromDate: "2026-10-08" });
    const c = e({ titleOfTheProgram: "c" });
    const d = e({ titleOfTheProgram: "d", fromDate: "2026-10-08" });
    const f = e({ titleOfTheProgram: "f", year: 2025 });
    expect(sortTrainingLatestFirst([a, c, b, d, f]).map((x) => x.titleOfTheProgram)).toEqual(["b", "d", "a", "f", "c"]);
  });

  it("breaks a same-start tie by the later end date, and keeps undated entries after the dated ones in stored order", () => {
    const short = e({ titleOfTheProgram: "short", fromDate: "2026-03-01", toDate: "2026-03-02" });
    const long = e({ titleOfTheProgram: "long", fromDate: "2026-03-01", toDate: "2026-03-10" });
    const oldMooc = e({ type: "MOOC", titleOfTheProgram: "old mooc", numberOfWeeks: 8 });
    const newMooc = e({ type: "MOOC", titleOfTheProgram: "new mooc", numberOfWeeks: 12 });
    expect(sortTrainingLatestFirst([oldMooc, short, newMooc, long]).map((x) => x.titleOfTheProgram)).toEqual(["long", "short", "old mooc", "new mooc"]);
  });

  it("does not change the list it is given", () => {
    const list = [e({ titleOfTheProgram: "a", fromDate: "2020-01-01" }), e({ titleOfTheProgram: "b", fromDate: "2024-01-01" })];
    sortTrainingLatestFirst(list);
    expect(list.map((x) => x.titleOfTheProgram)).toEqual(["a", "b"]);
  });
});
