export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { getAdminDb } from "@/lib/firebase/admin";
import { authorizedSection } from "@/lib/students/sectionInchargeAuth";
import { LAB_BATCH_SETTINGS, labBatchSettingId } from "@/lib/students/labBatchMode";
import { cleanPeriodChoices, splitUnitId } from "@/lib/students/labPeriodBatches";
import { sectionLabPeriods } from "@/lib/students/sectionLabsServer";

// PUT { sectionId, choices: { [periodKey]: { [unitId]: batch | null } } }: the class in-charge (or HOD) says
// which batch goes to which lab (unitId = subjectId) - or to which faculty of one shared lab (unitId =
// subjectId~facultyId) - in periods where two labs / two faculty of the section run side by side. Only the periods
// sent change; every unit of such a period is written together (batchByPeriod / batchByPeriodFaculty).

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF", "HOD");
    const body = (await readJsonBody(request)) as { sectionId?: unknown; choices?: unknown };
    const sectionId = typeof body.sectionId === "string" ? body.sectionId.trim() : "";
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    const auth = await authorizedSection(session, sectionId, { allowTimetableIncharge: true });
    if ("error" in auth) return auth.error;

    const { periods, batches } = await sectionLabPeriods(session.collegeId, auth.section);
    const cleaned = cleanPeriodChoices(body.choices, periods, batches);
    if (!cleaned.ok) return NextResponse.json({ error: cleaned.error }, { status: 400 });

    const db = getAdminDb();
    const col = db.collection("colleges").doc(session.collegeId).collection(LAB_BATCH_SETTINGS);
    // A choice is for a whole lab (unit = subjectId) or for one faculty of a lab two faculty share (subjectId~facultyId).
    interface Change { key: string; facultyId?: string; batch: string | null }
    const bySubject = new Map<string, Change[]>();
    const keyOf = new Map(periods.map((p) => [p.id, p.key]));
    for (const [id, row] of Object.entries(cleaned.choices)) {
      const key = keyOf.get(id) ?? id;
      for (const [unit, batch] of Object.entries(row)) {
        const { subjectId, facultyId } = splitUnitId(unit);
        bySubject.set(subjectId, [...(bySubject.get(subjectId) ?? []), { key, facultyId, batch }]);
      }
    }
    const now = new Date();
    await db.runTransaction(async (tx) => {
      const subjectIds = [...bySubject.keys()];
      const refs = subjectIds.map((subjectId) => col.doc(labBatchSettingId(sectionId, subjectId)));
      const snaps = refs.length ? await tx.getAll(...refs) : [];
      snaps.forEach((snap, i) => {
        const changes = bySubject.get(subjectIds[i])!;
        if (snap.exists) {
          const update: Record<string, unknown> = { updatedBy: session.uid, updatedAt: now };
          for (const c of changes) {
            if (c.facultyId) {
              // A faculty's own batch replaces the lab-wide one for that period.
              update[`batchByPeriodFaculty.${c.key}.${c.facultyId}`] = c.batch ?? FieldValue.delete();
              update[`batchByPeriod.${c.key}`] = FieldValue.delete();
            } else {
              update[`batchByPeriod.${c.key}`] = c.batch ?? FieldValue.delete();
              update[`batchByPeriodFaculty.${c.key}`] = FieldValue.delete();
            }
          }
          tx.update(refs[i], update);
        } else {
          const batchByPeriod: Record<string, string> = {};
          const batchByPeriodFaculty: Record<string, Record<string, string>> = {};
          for (const c of changes) {
            if (!c.batch) continue;
            if (c.facultyId) batchByPeriodFaculty[c.key] = { ...(batchByPeriodFaculty[c.key] ?? {}), [c.facultyId]: c.batch };
            else batchByPeriod[c.key] = c.batch;
          }
          if (Object.keys(batchByPeriod).length === 0 && Object.keys(batchByPeriodFaculty).length === 0) return;
          // The lab has no saved setting = it is No batch (the default). A choice for a period wins over the mode, so
          // choosing a batch here must not turn the whole lab Batch-wise: it is saved as No batch plus the period choice.
          tx.set(refs[i], {
            collegeId: session.collegeId, sectionId, subjectId: subjectIds[i], batchWise: false,
            ...(Object.keys(batchByPeriod).length ? { batchByPeriod } : {}),
            ...(Object.keys(batchByPeriodFaculty).length ? { batchByPeriodFaculty } : {}),
            updatedBy: session.uid, updatedAt: now,
          });
        }
      });
    });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "LAB_PERIOD_BATCHES_SET",
      performedBy: session.uid,
      performedByName: session.email || session.role,
      targetId: sectionId,
      details: { sectionId, choices: cleaned.choices },
    });
    const after = await sectionLabPeriods(session.collegeId, auth.section);
    return NextResponse.json({ periods: after.periods });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/section-lab-batch-settings/periods PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
