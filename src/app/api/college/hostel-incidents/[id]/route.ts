export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { aoContext, hostelError } from "@/lib/hostel/http";
import { respondHostelIncident } from "@/lib/hostel/incidents";

// Principal, Vice Principal, Hostel AO, and Super Admin can record follow-up action or resolve OPEN incidents for their college.
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db, locationId, collegeId, session } = await aoContext(["PRINCIPAL", "VICE_PRINCIPAL", "HOSTEL", "SUPER_ADMIN"]);
    const { id } = await params;
    const body = ((await readJsonBody(request)) ?? {}) as Record<string, unknown>;

    let name = session.role === "SUPER_ADMIN" ? "Super Admin" : session.email;
    if (session.role !== "SUPER_ADMIN") {
      const me = await db.collection("colleges").doc(collegeId).collection("users").doc(session.uid).get();
      name = (me.data() as { name?: string } | undefined)?.name || session.email;
    }

    const incident = await respondHostelIncident(
      db,
      locationId,
      { uid: session.uid, name, role: session.role },
      id,
      body,
      Date.now(),
      collegeId,
    );
    return NextResponse.json({ incident });
  } catch (err) {
    return hostelError(err, "college/hostel-incidents/[id] PATCH");
  }
}
