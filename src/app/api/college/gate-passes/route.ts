export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { GatePassError } from "@/lib/gatePasses/errors";
import { actingUser, authenticate, failure, GATE_PASS_ROLES, readJson, viewer } from "@/lib/gatePasses/http";
import { canRaisePass, eligibility, listApprovedToday, listForDepartment, listInbox, listMine, requestState, toView } from "@/lib/gatePasses/queries";
import { createPass } from "@/lib/gatePasses/service";
import { depsOf } from "@/lib/gatePasses/wiring";
import { isWorkingAsHod, workingAsHodFilter } from "@/lib/roles/workingAsHod";
import type { GatePass } from "@/lib/gatePasses/types";

// Day Scholar gate passes.
//   GET  ?view=eligibility { eligible, reason? } - is this student a Day Scholar (the menu entry shows only then), and why not
//   GET  ?view=status      { blocker, periods } - why a Day Scholar cannot raise a pass right now (null = can), and today's periods to pick from
//   GET  ?view=mine        passes I raised (a student)
//   GET  ?view=inbox       passes waiting for MY decision (HOD, class in-charge, mentor)
//   GET  ?view=approved    today's approved passes I may revoke (HOD, class in-charge, mentor)
//   GET  ?view=department  every status, today and the last 7 days, for the departments I head (HOD)
//   POST                   a student raises a pass for today: { reason, periods: [3, 4, 5] } - continuous periods that have not started

export async function GET(request: Request) {
  try {
    const session = await authenticate(...GATE_PASS_ROLES);
    const user = viewer(session);
    const db = getAdminDb();
    const deps = depsOf(db);
    const now = deps.clock.now();
    const url = new URL(request.url);
    const view = url.searchParams.get("view") ?? "mine";
    // The HOD pages ask `workAs=HOD`: only the students of the department picked in "Working as".
    const asHod = isWorkingAsHod(url) && user.roles.includes("HOD");
    const narrow = async (list: GatePass[]) => {
      if (!asHod) return list;
      const mine = await workingAsHodFilter(db, session.collegeId, session.uid);
      return list.filter((p) => mine({ department: p.department, year: p.year }));
    };

    if (view === "eligibility") return NextResponse.json(await eligibility(deps.directory, user));
    if (view === "status") return NextResponse.json((await canRaisePass(deps.directory, user)) ? await requestState(deps, user, now) : { blocker: null, periods: [] });
    if (view === "mine") return NextResponse.json({ passes: (await listMine(deps.store, user)).map((p) => toView(p, now)) });
    if (user.roles.every((r) => r === "STUDENT")) throw new GatePassError("FORBIDDEN", "You can't view this.");
    if (view === "inbox") return NextResponse.json({ passes: (await narrow(await listInbox(deps, user, now))).map((p) => toView(p, now)) });
    if (view === "approved") return NextResponse.json({ passes: (await narrow(await listApprovedToday(deps, user, now))).map((p) => toView(p, now)) });
    if (view === "department") return NextResponse.json({ passes: (await narrow(await listForDepartment(deps, user, now))).map((p) => toView(p, now)) });
    throw new GatePassError("INVALID", "Choose a valid view.");
  } catch (err) {
    return failure(err, "college/gate-passes GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await authenticate("STUDENT");
    const db = getAdminDb();
    const user = await actingUser(db, session);
    const deps = depsOf(db);
    const pass = await createPass(deps, user, await readJson(request));
    return NextResponse.json({ pass: toView(pass, deps.clock.now()) }, { status: 201 });
  } catch (err) {
    return failure(err, "college/gate-passes POST");
  }
}
