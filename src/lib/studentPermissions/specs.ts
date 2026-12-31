import type { RequestStatus, SearchFilter, SearchSpec } from "@/lib/approvals";
import { PERMISSION_KIND } from "./types";

// Specification pattern: each function returns ONE small, named filter as data. They are combined with `spec()` and
// handed to the store, which answers them from an index. Adding a view = composing specs, never loading rows and
// filtering them. (Only one multi-value filter - in / array-contains-any - may appear per spec; see approvals/search.ts.)

export type PermissionFilter = SearchFilter;

export const byOwnerDepartments = (names: readonly string[]): PermissionFilter => ({ field: "payload.ownerDepartment", op: "in", value: names });
export const byOwnerDepartment = (name: string): PermissionFilter => ({ field: "payload.ownerDepartment", op: "==", value: name });
export const byScopes = (names: readonly string[]): PermissionFilter => ({ field: "scope", op: "in", value: names });
export const byPendingKeys = (keys: readonly string[]): PermissionFilter => ({ field: "pendingKey", op: "in", value: keys });
export const byAltPendingKeys = (keys: readonly string[]): PermissionFilter => ({ field: "altPendingKeys", op: "array-contains-any", value: keys });
export const byStudentIds = (ids: readonly string[]): PermissionFilter => ({ field: "payload.studentIds", op: "array-contains-any", value: ids });
export const bySection = (section: string, year: number): PermissionFilter => ({ field: "payload.sectionKeys", op: "array-contains", value: `${section}|${year}` });
export const byMentor = (uid: string): PermissionFilter => ({ field: "payload.mentorUids", op: "array-contains", value: uid });
export const byIncharge = (uid: string): PermissionFilter => ({ field: "payload.inchargeUid", op: "==", value: uid });
export const byIncharges = (uids: readonly string[]): PermissionFilter => ({ field: "payload.inchargeUid", op: "in", value: uids });
export const byGuide = (uid: string): PermissionFilter => ({ field: "payload.guideUid", op: "==", value: uid });
export const byRequester = (uid: string): PermissionFilter => ({ field: "requesterUid", op: "==", value: uid });
export const byProofState = (state: string): PermissionFilter => ({ field: "payload.afterProof.status", op: "==", value: state });
export const byCategoryGroup = (groupId: string): PermissionFilter => ({ field: "payload.groupId", op: "==", value: groupId });
export const byYear = (year: number): PermissionFilter => ({ field: "payload.years", op: "array-contains", value: year });

export const spec = (filters: readonly PermissionFilter[], status?: RequestStatus): SearchSpec =>
  ({ kind: PERMISSION_KIND, filters, ...(status ? { status } : {}) });
