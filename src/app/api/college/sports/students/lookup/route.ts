export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { validateExactRegdNoQuery } from "@/lib/sports/logic";
import {
  failSportsApi,
  loadLocationColleges,
  requireAssignedCoachForGame,
} from "@/lib/sports/server";
import type { StudentRecord } from "@/types";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";

/**
 * Exact Registration Number lookup across all colleges in the location participating in the game.
 * Privacy invariant: NEVER lists/browses students; returns ONLY exact `rollNumber` match(es).
 */
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("SPECIAL_FACULTY");
    const { searchParams } = new URL(request.url);
    const gameId = String(searchParams.get("gameId") ?? "").trim();
    const rawRegd = searchParams.get("regdNo");

    if (!gameId) {
      return NextResponse.json({ error: "Game ID is required." }, { status: 400 });
    }
    const check = validateExactRegdNoQuery(rawRegd);
    if (!check.ok) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }

    const authz = await requireAssignedCoachForGame({ session, gameId });
    if (!authz.ok) return authz.response;

    const { db, college, game } = authz;
    const locColleges = await loadLocationColleges(db, college.locationId, true);
    const eligibleColleges = locColleges.filter((c) => game.collegeIds.includes(c.id));

    const exactRaw = String(rawRegd ?? "").trim();
    const candidates = Array.from(new Set([check.regdNo, exactRaw, exactRaw.toLowerCase()].filter(Boolean)));

    const matches: {
      studentId: string;
      rollNumber: string;
      name: string;
      collegeId: string;
      collegeName: string;
      department: string;
      year: number;
      sectionName: string;
      mobileNo?: string;
    }[] = [];

    await Promise.all(
      eligibleColleges.map(async (c) => {
        const snap = await db
          .collection("colleges")
          .doc(c.id)
          .collection("students")
          .where("rollNumber", "in", candidates.slice(0, 10))
          .limit(5)
          .get();

        for (const doc of snap.docs) {
          const s = doc.data() as StudentRecord;
          if (s.status && s.status !== "REGULAR") continue;
          if (String(s.rollNumber ?? "").trim().toUpperCase() !== check.regdNo) continue;
          const hidden = await hiddenKeysFor(db, c.id, session.role);
          matches.push({
            studentId: doc.id,
            rollNumber: s.rollNumber,
            name: s.name,
            collegeId: c.id,
            collegeName: c.name,
            department: s.department,
            year: s.year,
            sectionName: s.section,
            ...(hidden?.has("mobileNo") ? {} : { mobileNo: s.mobileNo }),
          });
        }
      })
    );

    return NextResponse.json({ students: matches });
  } catch (err) {
    return failSportsApi(err, "college/sports/students/lookup GET");
  }
}

