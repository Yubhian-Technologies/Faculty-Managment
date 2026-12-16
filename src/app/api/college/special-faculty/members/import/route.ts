export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { failSportsApi, forbidUnlessCollegeAdmin } from "@/lib/sports/server";
import { createSpecialFacultyMember } from "@/lib/sports/specialFacultyServer";
import type { SpecialDepartment, SpecialFacultyMember } from "@/types";

interface ImportRow {
  name?: string;
  email?: string;
  password?: string;
  department?: string;
  employeeId?: string;
  mobileNo?: string;
  designation?: string;
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    const forbidden = forbidUnlessCollegeAdmin(session);
    if (forbidden) return forbidden;

    const body = (await readJsonBody(request)) as { records?: ImportRow[] };
    const records = Array.isArray(body.records) ? body.records : [];
    if (records.length === 0) {
      return NextResponse.json({ error: "No records provided to import." }, { status: 400 });
    }

    const db = getAdminDb();
    const [deptSnap, existingSnap] = await Promise.all([
      db.collection("colleges").doc(session.collegeId).collection("specialDepartments").get(),
      db.collection("colleges").doc(session.collegeId).collection("specialFaculty").get(),
    ]);

    const deptByKey = new Map<string, SpecialDepartment>();
    for (const d of deptSnap.docs) {
      const dept = { ...(d.data() as SpecialDepartment), id: d.id };
      if (!dept.isActive) continue;
      deptByKey.set(dept.name.trim().toLowerCase(), dept);
      deptByKey.set(dept.code.trim().toLowerCase(), dept);
      deptByKey.set(dept.id.trim().toLowerCase(), dept);
    }

    const existingEmails = new Set(
      existingSnap.docs.map((d) => (d.data() as SpecialFacultyMember).email?.trim().toLowerCase()).filter(Boolean)
    );

    const created: SpecialFacultyMember[] = [];
    const failed: { row: number; email: string; error: string }[] = [];

    for (let i = 0; i < records.length; i++) {
      const row = records[i];
      const rowNum = i + 2;
      const name = String(row.name ?? "").trim();
      const email = String(row.email ?? "").trim().toLowerCase();
      const password = String(row.password ?? "");
      const deptKey = String(row.department ?? "").trim().toLowerCase();

      if (!name || !email || password.length < 8 || !deptKey) {
        failed.push({
          row: rowNum,
          email: email || "-",
          error: "Name, Email, Password (min 8 chars), and Department are required.",
        });
        continue;
      }

      const dept = deptByKey.get(deptKey);
      if (!dept) {
        failed.push({
          row: rowNum,
          email,
          error: `Special department "${row.department}" does not exist or is inactive.`,
        });
        continue;
      }

      if (existingEmails.has(email)) {
        failed.push({ row: rowNum, email, error: "Email already exists in Special Faculty." });
        continue;
      }

      try {
        const member = await createSpecialFacultyMember(db, {
          collegeId: session.collegeId,
          name,
          email,
          password,
          department: dept,
          employeeId: row.employeeId,
          mobileNo: row.mobileNo,
          designation: row.designation,
        });
        existingEmails.add(email);
        created.push(member);
      } catch (err) {
        const msg =
          err && typeof err === "object" && "code" in err && err.code === "auth/email-already-exists"
            ? "An account with this email already exists."
            : err instanceof Error
              ? err.message
              : "Failed to create account";
        failed.push({ row: rowNum, email, error: msg });
      }
    }

    return NextResponse.json({ createdCount: created.length, created, failed });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/members/import POST");
  }
}

