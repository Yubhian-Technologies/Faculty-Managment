import type { Firestore } from "firebase-admin/firestore";
import { staffRoster, type UploadPerson } from "@/lib/faculty/monthlyUpload";
import { monthDates } from "@/lib/faculty/monthlyUploadSheet";
import { todayISODate } from "@/lib/leave/dayCounter";
import { effectiveStatus } from "@/lib/attendance/pendingDay";
import { computeMonthlyLeaveSummary, computeYearlyLeaveSummary, type PeriodLeaveSummary } from "@/lib/leave/monthlySummary";

// The College Office's summary of the people it manages, for a month or a year. It counts only what has been recorded:
// a day nobody has entered yet is never "Absent" (an empty period reads "Not Updated").

export const SUMMARY_LEAVE_CODES = ["CL", "SL", "SCL", "EL", "OD"] as const;
type Code = (typeof SUMMARY_LEAVE_CODES)[number];

export interface SummaryRow {
  employeeId: string; name: string; department: string; groupLabel: string; staffType: string; category: string; designation: string;
  workingDays: number;
  /** Working days with an entry; 0 = Not Updated. */
  recordedDays: number;
  present: number; absent: number; halfDays: number;
  leave: Partial<Record<Code, number>>;
  /** Leave beyond balance, plus days absent without leave (a half day counts 0.5) - the same days payroll deducts. */
  lopDays: number;
  balance: Partial<Record<Code, number>>;
}

export const isPeriod = (v: string) => /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(v);

/** `period` is "YYYY-MM" or "YYYY"; days after today are left out. */
export async function staffSummary(db: Firestore, collegeId: string, period: string, today = todayISODate()): Promise<SummaryRow[]> {
  const year = Number(period.slice(0, 4));
  const month = period.length === 7 ? Number(period.slice(5)) : null;
  const months = month ? [period] : Array.from({ length: 12 }, (_, i) => `${period}-${String(i + 1).padStart(2, "0")}`);
  const { people } = await staffRoster(db, collegeId, months.flatMap(monthDates), today);
  if (!people.length) return [];

  const records = db.collection("colleges").doc(collegeId).collection("attendanceRecords");
  const statusOf = new Map<string, string>();
  for (let i = 0; i < people.length; i += 30) {
    const snap = await records.where("facultyId", "in", people.slice(i, i + 30).map((p) => p.uid)).get();
    // An old automatic missed check-out reads as waiting (Not Checked Out), never as Loss of Pay.
    for (const d of snap.docs) statusOf.set(d.id, effectiveStatus(d.data()));
  }

  const leaveOf = async (p: UploadPerson): Promise<PeriodLeaveSummary> =>
    month ? computeMonthlyLeaveSummary(db, collegeId, p.uid, year, month) : (await computeYearlyLeaveSummary(db, collegeId, p.uid, year)).totals;

  const rows: SummaryRow[] = [];
  // Ten at a time: each person's leave register is several reads.
  for (let i = 0; i < people.length; i += 10) {
    rows.push(...await Promise.all(people.slice(i, i + 10).map(async (p) => {
      const statuses = p.workingDates.map((d) => statusOf.get(`${p.uid}_${d}`)).filter((s): s is string => !!s);
      const count = (status: string) => statuses.filter((s) => s === status).length;
      const summary = await leaveOf(p);
      const leave: SummaryRow["leave"] = {};
      const balance: SummaryRow["balance"] = {};
      for (const code of SUMMARY_LEAVE_CODES) {
        const t = summary.types[code];
        if (t?.taken) leave[code] = t.taken;
        if (t?.clb !== undefined) balance[code] = t.clb;
      }
      const absent = count("ABSENT"), halfDays = count("HALF_DAY");
      return {
        employeeId: p.employeeId, name: p.name, department: p.department, groupLabel: p.groupLabel,
        staffType: p.staffType, category: p.category, designation: p.designation,
        workingDays: p.workingDates.length, recordedDays: statuses.length,
        present: count("PRESENT"), absent, halfDays, leave,
        lopDays: summary.lopDays + absent + halfDays / 2, balance,
      };
    })));
  }
  return rows;
}
