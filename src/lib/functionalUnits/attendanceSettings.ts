// Functional Units - where and when a person checks in.
//
// A faculty member (or head) in a functional unit checks in at the UNIT's place and timings, set by the campus
// Administration on the top unit (a sub-unit works to its parent's). Everyone else: their college's, exactly as before.
// The attendance record still lives in the person's own college and stores the cut-off in force (`lateAfter`), so
// every report reads it unchanged and a later change of the unit's timings never rewrites history.
//
// Cost: one get of the person's lookup doc (functionalUnitOf) per call (fresh, so a membership change applies at once),
// plus the unit doc(s) for a member, kept 60 s per server instance. A unit with no timings saved uses the college's; a unit with no place saved refuses
// check-in with a clear message (never a silent fall back to the college's area).

import type { Firestore } from "firebase-admin/firestore";
import { officeUnitTimings } from "@/lib/officeUnits/server";
import { HALF_DAY_SPLIT } from "@/lib/leave/leaveDayParts";
import { lateAfterOf, type AttendanceTimings } from "@/lib/attendance/attendanceTimings";
import { isValidCampusLocation, type CampusLocation } from "@/lib/attendance/geofence";
import { collegeEndTime, collegeLateAfter, loadAttendanceTimings } from "@/lib/attendance/attendanceTimingsServer";
import type { FunctionalUnit, UnitMembership } from "@/types/functionalUnit";

type Db = Firestore;

export interface PersonAttendanceSettings {
  /** The unit whose place / timings apply, or null = the college's. */
  unit: { id: string; name: string; locationId: string } | null;
  /** Where they must be to check in / out. null = not set (see `areaMissingMessage`). */
  campusLocation: CampusLocation | null;
  /** Start + grace ("HH:MM"). */
  lateAfter: string;
  /** Closing time, or null = no early check-out rule. */
  endTime: string | null;
  /** The cut-off on a forenoon-leave day (1 PM + grace). */
  forenoonLateAfter: () => Promise<string>;
  /** The refusal when `campusLocation` is null. */
  areaMissingMessage: string;
}

export const UNIT_AREA_MISSING = (unitName: string) =>
  `The check-in area of ${unitName} is not set yet - contact the campus Administration.`;
export const COLLEGE_AREA_MISSING = "Campus location is not configured for your college — contact your Super Admin";

// The unit's own settings, kept 60 s per server instance (`clearUnitSettingsCache` - called by updateUnit - empties it).
/** `collegeId` = a college unit (Exam Cell, Library ...): with no area saved it checks in inside its college's area. */
type UnitSettingsSource = { name: string; active: boolean; timings: AttendanceTimings | null; campusLocation: CampusLocation | null; collegeId: string | null } | null;
const unitCache = new Map<string, { at: number; value: Promise<UnitSettingsSource> }>();
export function clearUnitSettingsCache(): void { unitCache.clear(); }

function unitSettings(db: Db, locationId: string, unitId: string): Promise<UnitSettingsSource> {
  const key = `${locationId}/${unitId}`;
  const hit = unitCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = db.collection("locations").doc(locationId).collection("functionalUnits").doc(unitId).get().then(async (snap) => {
    if (!snap.exists) return null;
    const u = snap.data() as FunctionalUnit;
    // A sub-unit works to its main unit's place and timings (and is closed with it).
    let source = u;
    if (u.parentId) {
      const p = await db.collection("locations").doc(locationId).collection("functionalUnits").doc(u.parentId).get();
      if (!p.exists) return null;
      source = p.data() as FunctionalUnit;
      if (!source.active) return { name: u.name, active: false, timings: null, campusLocation: null, collegeId: null };
    }
    return {
      name: u.name,
      active: !!u.active,
      timings: source.timings ?? null,
      campusLocation: source.campusLocation && isValidCampusLocation(source.campusLocation) ? source.campusLocation : null,
      collegeId: source.collegeId ?? null,
    };
  });
  if (unitCache.size > 500) unitCache.clear();
  unitCache.set(key, { at: Date.now(), value });
  value.catch(() => { if (unitCache.get(key)?.value === value) unitCache.delete(key); });
  return value;
}

/** The unit a login is in now (read fresh - a membership change applies at once), with its main unit's settings. */
export async function unitAttendanceSource(db: Db, collegeId: string, uid: string): Promise<{ unitId: string; unitName: string; locationId: string; timings: AttendanceTimings | null; campusLocation: CampusLocation | null; unitCollegeId: string | null } | null> {
  if (!uid) return null;
  const m = await db.collection("colleges").doc(collegeId).collection("functionalUnitOf").doc(uid).get();
  const data = m.data() as UnitMembership | undefined;
  const active = data?.active;
  if (!active || !data?.locationId) return null;
  const u = await unitSettings(db, data.locationId, active.unitId);
  if (!u || !u.active) return null;
  return { unitId: active.unitId, unitName: u.name, locationId: data.locationId, timings: u.timings, campusLocation: u.campusLocation, unitCollegeId: u.collegeId };
}

/**
 * Where and when this login checks in. Reads: the lookup doc (always), the unit (cached) for a member, the college
 * doc for everyone else (the routes read it anyway); the college's cut-off / End Time through the same 60 s caches
 * as before.
 */
export async function attendanceSettingsFor(db: Db, collegeId: string, uid: string): Promise<PersonAttendanceSettings> {
  const found = await unitAttendanceSource(db, collegeId, uid);
  const src = found && !found.campusLocation && found.unitCollegeId
    ? { ...found, campusLocation: await collegeArea(db, found.unitCollegeId) }
    : found;
  if (src) {
    if (src.timings) {
      const t = src.timings;
      return {
        unit: { id: src.unitId, name: src.unitName, locationId: src.locationId },
        campusLocation: src.campusLocation,
        lateAfter: lateAfterOf(t),
        endTime: t.endTime ?? null,
        forenoonLateAfter: async () => lateAfterOf({ startTime: HALF_DAY_SPLIT, graceMinutes: t.graceMinutes }),
        areaMissingMessage: UNIT_AREA_MISSING(src.unitName),
      };
    }
    // No unit timings saved: the college's timings, the unit's place.
    const [lateAfter, endTime] = await Promise.all([collegeLateAfter(db, collegeId), collegeEndTime(db, collegeId)]);
    return {
      unit: { id: src.unitId, name: src.unitName, locationId: src.locationId },
      campusLocation: src.campusLocation, lateAfter, endTime,
      forenoonLateAfter: () => collegeForenoon(db, collegeId),
      areaMissingMessage: UNIT_AREA_MISSING(src.unitName),
    };
  }
  // An office unit with its own timings (Staff > Office Units): the college's place, the unit's timings.
  const own = await officeUnitTimings(db, collegeId, uid);
  if (own) {
    const snap = await db.collection("colleges").doc(collegeId).get();
    return {
      unit: null,
      campusLocation: (snap.data() as { campusLocation?: CampusLocation } | undefined)?.campusLocation ?? null,
      lateAfter: lateAfterOf(own), endTime: own.endTime ?? null,
      forenoonLateAfter: async () => shiftForenoonLateAfter(own),
      areaMissingMessage: COLLEGE_AREA_MISSING,
    };
  }
  const [collegeSnap, lateAfter, endTime] = await Promise.all([
    db.collection("colleges").doc(collegeId).get(),
    collegeLateAfter(db, collegeId),
    collegeEndTime(db, collegeId),
  ]);
  const college = collegeSnap.data() as { campusLocation?: CampusLocation } | undefined;
  return {
    unit: null,
    campusLocation: college?.campusLocation ?? null,
    lateAfter, endTime,
    forenoonLateAfter: () => collegeForenoon(db, collegeId),
    areaMissingMessage: COLLEGE_AREA_MISSING,
  };
}

/** A shift's cut-off on a forenoon-leave day: 1 PM, or the shift's own start when that is later. */
const shiftForenoonLateAfter = (s: AttendanceTimings) =>
  lateAfterOf({ startTime: s.startTime > HALF_DAY_SPLIT ? s.startTime : HALF_DAY_SPLIT, graceMinutes: s.graceMinutes });

// On a forenoon-leave day the working day starts at 1 PM: the cut-off is 1 PM + the grace (read fresh, as before).
/** A college's own check-in area (a college unit with none of its own). */
async function collegeArea(db: Db, collegeId: string): Promise<CampusLocation | null> {
  const c = (await db.collection("colleges").doc(collegeId).get()).data() as { campusLocation?: CampusLocation } | undefined;
  return c?.campusLocation && isValidCampusLocation(c.campusLocation) ? c.campusLocation : null;
}

const collegeForenoon = async (db: Db, collegeId: string) =>
  lateAfterOf({ startTime: HALF_DAY_SPLIT, graceMinutes: (await loadAttendanceTimings(db, collegeId)).graceMinutes });

// `dateKey` (below) = the day being judged, for office-unit shift timetables; default today.
/** The person's Late cut-off ("HH:MM"): the unit's for a unit member with timings, else the college's (cached). */
export async function personLateAfter(db: Db, collegeId: string, uid: string, dateKey?: string): Promise<string> {
  const src = await unitAttendanceSource(db, collegeId, uid);
  if (src?.timings) return lateAfterOf(src.timings);
  const own = src ? null : await officeUnitTimings(db, collegeId, uid, dateKey);
  return own ? lateAfterOf(own) : collegeLateAfter(db, collegeId);
}

/** The forenoon-leave cut-off (1 PM + grace): the unit's grace for a unit member with timings, else the college's. */
export async function personForenoonLateAfter(db: Db, collegeId: string, uid: string, dateKey?: string): Promise<string> {
  const src = await unitAttendanceSource(db, collegeId, uid);
  if (!src) {
    const shift = await officeUnitTimings(db, collegeId, uid, dateKey);
    return shift ? shiftForenoonLateAfter(shift) : collegeForenoon(db, collegeId);
  }
  return src.timings ? lateAfterOf({ startTime: HALF_DAY_SPLIT, graceMinutes: src.timings.graceMinutes }) : collegeForenoon(db, collegeId);
}

/** The person's closing time, or null. */
export async function personEndTime(db: Db, collegeId: string, uid: string, dateKey?: string): Promise<string | null> {
  const src = await unitAttendanceSource(db, collegeId, uid);
  const own = src ? src.timings : await officeUnitTimings(db, collegeId, uid, dateKey);
  return own ? own.endTime ?? null : collegeEndTime(db, collegeId);
}
