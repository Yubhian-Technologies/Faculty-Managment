// Where exam fee records live.
import type { Firestore } from "firebase-admin/firestore";
import type { ExamRegistration, Payment } from "@/types";

const college = (db: Firestore, c: string) => db.collection("colleges").doc(c);
export const examFeeSettingsRef = (db: Firestore, c: string) => college(db, c).collection("settings").doc("examFee");
export const notificationsCol = (db: Firestore, c: string) => college(db, c).collection("examNotifications");
export const registrationsCol = (db: Firestore, c: string) => college(db, c).collection("examRegistrations");
export const registrationId = (notificationId: string, studentId: string) => `${notificationId}__${studentId}`;
export const registrationRef = (db: Firestore, c: string, notificationId: string, studentId: string) =>
  registrationsCol(db, c).doc(registrationId(notificationId, studentId));

export const emptyRegistration = (
  collegeId: string, notificationId: string,
  p: Pick<Payment, "studentId" | "studentUid" | "studentName" | "studentRollNumber" | "studentDepartment">,
): ExamRegistration => ({
  id: registrationId(notificationId, p.studentId), collegeId, notificationId, studentId: p.studentId, studentUid: p.studentUid,
  rollNumber: p.studentRollNumber, name: p.studentName, branch: p.studentDepartment ?? "", paid: {}, finePaid: 0, payments: [], updatedAt: "",
});
