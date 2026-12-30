export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { authenticate, collegeFor, failure } from "@/lib/visitorPasses/http";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import { VISITOR_OFFICE_ROLES } from "@/types/visitorPass";
import { isNonStaffRole } from "@/lib/roles/removedRoles";

// Who a visitor can be sent to: staff (name, role, department - nothing else) and offices, for the walk-in and
// apply forms. Cached 5 minutes per college.
const cache = new Map<string, { at: number; v: unknown }>();

export async function GET(request: Request) {
  try {
    const { db, actor } = await authenticate();
    const c = collegeFor(actor, new URL(request.url).searchParams.get("collegeId"));
    const hit = cache.get(c);
    if (hit && Date.now() - hit.at < 300_000) return NextResponse.json(hit.v);
    const col = db.collection("colleges").doc(c);
    const [users, depts] = await Promise.all([
      col.collection("users").select("name", "role", "department", "isActive").get(),
      col.collection("departments").select("name", "isActive").get(),
    ]);
    const people = users.docs
      .map((d) => ({ uid: d.id, ...(d.data() as { name?: string; role?: string; department?: string; isActive?: boolean }) }))
      .filter((u) => u.isActive !== false && u.name && u.role && !isNonStaffRole(u.role))
      .map((u) => ({ uid: u.uid, name: u.name!, role: ROLE_LABELS[u.role as UserRole] ?? u.role!, department: u.department ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const departments = depts.docs.map((d) => d.data() as { name?: string; isActive?: boolean }).filter((d) => d.name && d.isActive !== false).map((d) => d.name!).sort();
    const offices = VISITOR_OFFICE_ROLES.map((role) => ({ role, label: role === "HOD" ? "HOD of a Department" : ROLE_LABELS[role as UserRole] ?? role }));
    const v = { people, departments, offices };
    cache.set(c, { at: Date.now(), v });
    return NextResponse.json(v);
  } catch (err) {
    return failure(err, "college/visitor-passes/hosts GET");
  }
}
