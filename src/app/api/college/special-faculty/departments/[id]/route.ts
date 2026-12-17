export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { failSportsApi, forbidUnlessCollegeAdmin } from "@/lib/sports/server";
import type { SpecialDepartment } from "@/types";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const { id } = await params;
    const body = (await readJsonBody(request)) as { name?: string; code?: string; description?: string; isActive?: boolean };
    const db = getAdminDb();
    const col = db.collection("colleges").doc(session.collegeId).collection("specialDepartments");
    const ref = col.doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Special department not found." }, { status: 404 });
    }
    const current = snap.data() as SpecialDepartment;
    const name = body.name !== undefined ? String(body.name).trim() : current.name;
    const code = body.code !== undefined ? String(body.code).trim().toUpperCase() : current.code;
    const description = body.description !== undefined ? String(body.description).trim() : current.description ?? "";
    const isActive = body.isActive !== undefined ? Boolean(body.isActive) : current.isActive !== false;

    if (!name || !code) {
      return NextResponse.json({ error: "Department name and code are required." }, { status: 400 });
    }

    const others = await col.get();
    const conflict = others.docs.find((d) => {
      if (d.id === id) return false;
      const data = d.data() as SpecialDepartment;
      return data.name?.trim().toLowerCase() === name.toLowerCase() || data.code?.trim().toUpperCase() === code;
    });
    if (conflict) {
      return NextResponse.json({ error: "Another special department already uses that name or code." }, { status: 409 });
    }

    const now = new Date();
    const batch = db.batch();
    batch.update(ref, { name, code, description, isActive, updatedAt: now });

    // Keep denormalized departmentName on specialFaculty synced if renamed.
    if (name !== current.name) {
      const membersSnap = await db
        .collection("colleges")
        .doc(session.collegeId)
        .collection("specialFaculty")
        .where("departmentId", "==", id)
        .get();
      for (const m of membersSnap.docs) {
        batch.update(m.ref, { departmentName: name, updatedAt: now });
      }
    }
    await batch.commit();
    return NextResponse.json({ department: { id, collegeId: session.collegeId, name, code, description, isActive } });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/departments/[id] PATCH");
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const { id } = await params;
    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("specialDepartments").doc(id);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Special department not found." }, { status: 404 });
    }

    const membersSnap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("specialFaculty")
      .where("departmentId", "==", id)
      .limit(1)
      .get();
    if (!membersSnap.empty) {
      return NextResponse.json(
        { error: "Deactivate or move existing faculty in this department before deleting it." },
        { status: 409 }
      );
    }

    await ref.delete();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/departments/[id] DELETE");
  }
}

