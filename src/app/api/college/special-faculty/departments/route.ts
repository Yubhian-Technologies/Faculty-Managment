export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { failSportsApi, forbidUnlessCollegeAdmin } from "@/lib/sports/server";
import type { SpecialDepartment } from "@/types";

export async function GET() {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN");
    const db = getAdminDb();
    const snap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("specialDepartments")
      .orderBy("name")
      .get();
    const departments = snap.docs.map((d) => ({ ...(d.data() as SpecialDepartment), id: d.id }));
    return NextResponse.json({ departments });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/departments GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const body = (await readJsonBody(request)) as { name?: string; code?: string; description?: string };
    const name = String(body.name ?? "").trim();
    const code = String(body.code ?? "").trim().toUpperCase();
    const description = String(body.description ?? "").trim();
    if (!name || !code) {
      return NextResponse.json({ error: "Department name and short code are required." }, { status: 400 });
    }

    const db = getAdminDb();
    const col = db.collection("colleges").doc(session.collegeId).collection("specialDepartments");
    const existing = await col.get();
    const duplicate = existing.docs.find((d) => {
      const data = d.data() as SpecialDepartment;
      return data.name?.trim().toLowerCase() === name.toLowerCase() || data.code?.trim().toUpperCase() === code;
    });
    if (duplicate) {
      return NextResponse.json({ error: "A special department with this name or code already exists." }, { status: 409 });
    }

    const now = new Date();
    const ref = col.doc();
    await ref.set({
      collegeId: session.collegeId,
      name,
      code,
      ...(description ? { description } : {}),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    return NextResponse.json(
      { department: { id: ref.id, collegeId: session.collegeId, name, code, description, isActive: true } },
      { status: 201 }
    );
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/departments POST");
  }
}

