import type { ApproverDirectory } from "./ports";
import type { GatePass } from "./types";

/**
 * The class in-charge and mentor RIGHT NOW. A pass stores the two it was raised with, but a mentor or
 * in-charge can change the same day; whoever holds the role now decides, not the one who held it then.
 * Falls back to the stored pair when the student can't be read.
 */
export async function withLiveApprovers(directory: ApproverDirectory, collegeId: string, pass: GatePass): Promise<GatePass> {
  if (pass.status !== "PENDING" && pass.status !== "APPROVED") return pass;
  const student = await directory.studentByUid(collegeId, pass.studentUid);
  if (!student) return pass;
  const owner = await directory.ownerOfSection(collegeId, student);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the stored pair is replaced by the live one
  const { inchargeUid: _i, mentorUid: _m, ...rest } = pass;
  const inchargeUid = owner.inchargeUid && owner.inchargeUid !== pass.studentUid ? owner.inchargeUid : undefined;
  const mentorUid = student.mentorUid && student.mentorUid !== pass.studentUid ? student.mentorUid : undefined;
  return { ...rest, ...(inchargeUid ? { inchargeUid } : {}), ...(mentorUid ? { mentorUid } : {}) };
}
