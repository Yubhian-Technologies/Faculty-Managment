import type { ApproverDirectory } from "./ports";
import type { GatePass, StudentView } from "./types";

/** The pass with the student's section (and the department that owns it), class in-charge and mentor as they are now. */
export function withStudent(pass: GatePass, student: StudentView, owner: Awaited<ReturnType<ApproverDirectory["ownerOfSection"]>>): GatePass {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the stored pair is replaced by the live one
  const { inchargeUid: _i, mentorUid: _m, ...rest } = pass;
  const inchargeUid = owner.inchargeUid && owner.inchargeUid !== pass.studentUid ? owner.inchargeUid : undefined;
  const mentorUid = student.mentorUid && student.mentorUid !== pass.studentUid ? student.mentorUid : undefined;
  return {
    ...rest, department: owner.department, year: student.year,
    section: student.section || pass.section, // taken out of a section: keep the last one, the pass still has to say something
    approverUids: Array.from(new Set([inchargeUid, mentorUid].filter((u): u is string => !!u))),
    ...(inchargeUid ? { inchargeUid } : {}), ...(mentorUid ? { mentorUid } : {}),
  };
}

/**
 * The section, class in-charge and mentor RIGHT NOW. A pass stores the ones it was raised with, but the student can move, or a mentor or
 * in-charge change, the same day; whoever holds the role now decides, not the one who held it then.
 * Falls back to what is stored when the student can't be read.
 */
export async function withLiveApprovers(directory: ApproverDirectory, collegeId: string, pass: GatePass): Promise<GatePass> {
  if (pass.status !== "PENDING" && pass.status !== "APPROVED") return pass;
  const student = await directory.studentByUid(collegeId, pass.studentUid);
  if (!student) return pass;
  return withStudent(pass, student, await directory.ownerOfSection(collegeId, student));
}

/** The pass's periods an approved Student Permission covers. Only ever shown, so a failed lookup must never stop a request or a decision. */
export async function permittedOf(directory: ApproverDirectory, collegeId: string, pass: Pick<GatePass, "passDate" | "studentId" | "periods">): Promise<number[]> {
  if (!pass.periods?.length) return [];
  try {
    return await directory.permittedPeriods(collegeId, pass.passDate, pass.studentId, pass.periods.map((p) => p.period));
  } catch (err) {
    console.error("[gate-passes] permission lookup failed", err);
    return [];
  }
}
