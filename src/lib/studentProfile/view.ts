import type { Firestore } from "firebase-admin/firestore";
import { canDownloadProfile, type ProfileViewer } from "./access";
import type { StudentRecord } from "@/types";

// Who sees which tab of the on-screen student profile. Same people as the Profile PDF (access.ts), plus the College
// Office, which sees every tab except Counselling. Documents stay with the roles the documents route already allows.

export type ViewViewer = ProfileViewer | "OFFICE";

export interface ProfileViewAccess { counselling: boolean; documents: boolean }

export function viewAccessOf(viewer: ViewViewer, roles: readonly string[]): ProfileViewAccess {
  return {
    counselling: viewer !== "OFFICE",
    documents: roles.some((r) => ["COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR"].includes(r)),
  };
}

export async function profileViewAccess(
  db: Firestore,
  session: { uid: string; role: string; realRole?: string; roles?: string[]; collegeId: string },
  student: Pick<StudentRecord, "department" | "year" | "courseId" | "mentorUid">,
): Promise<ProfileViewAccess | null> {
  const roles = [session.role, session.realRole, ...(session.roles ?? [])].filter((r): r is string => !!r);
  const viewer: ViewViewer | null = (await canDownloadProfile(db, session, student)) ?? (roles.includes("COLLEGE_OFFICE") ? "OFFICE" : null);
  return viewer ? viewAccessOf(viewer, roles) : null;
}
