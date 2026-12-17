import type { CampusLocation } from "@/lib/attendance/geofence";

// Hostel (lib/hostel). Everything lives under locations/{locationId}/ - a block is shared by the colleges of the location.
export type HostelGender = "BOYS" | "GIRLS";

export interface HostelBlock {
  id: string;
  name: string;
  /** Short code shown on lists, e.g. "A". Unique within the location. */
  code: string;
  gender: HostelGender;
  /** Number of floors including the ground floor (floor numbers 0 .. floors - 1). */
  floors: number;
  /** Logins (WARDEN) looking after this block. */
  wardenUids: string[];
  /** Optional geofence boundary students must be inside to self-mark hostel attendance. */
  geofence?: CampusLocation | null;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface HostelRoom {
  id: string;
  blockId: string;
  /** 0 = ground floor. */
  floor: number;
  roomNo: string;
  ac: boolean;
  /** Beds are numbered 1 .. beds; they are not stored as documents. */
  beds: number;
  active: boolean;
  createdAtMs: number;
}

export type AllotmentAction = "ALLOTTED" | "TRANSFERRED" | "VACATED";

export interface HostelAllotmentEvent {
  atMs: number;
  byUid: string;
  byName: string;
  action: AllotmentAction;
  detail: string;
}

export interface HostelAllotment {
  /** `${collegeId}__${studentId}` - one per student, ever. */
  id: string;
  collegeId: string;
  studentId: string;
  name: string;
  regdNo: string;
  gender: string;
  blockId: string;
  roomId: string;
  bedNo: number;
  status: "ACTIVE" | "VACATED";
  sinceMs: number;
  vacatedAtMs?: number;
  history: HostelAllotmentEvent[];
}

export interface HostelRep {
  /** `${collegeId}__${studentId}` */
  id: string;
  collegeId: string;
  studentId: string;
  name: string;
  regdNo: string;
  blockId: string;
  appointedByUid: string;
  appointedByName: string;
  atMs: number;
}

export type HostelSupportRole = "CARETAKER" | "AYAH";
export type HostelCaretakerAssignmentScope = "BLOCK" | "FLOORS" | "ROOMS";

export interface HostelCaretakerAssignment {
  scope: HostelCaretakerAssignmentScope;
  floors: number[];
  roomIds: string[];
  updatedAtMs: number;
  updatedByUid: string;
  updatedByName: string;
}

export interface HostelCaretaker {
  id: string;
  name: string;
  role: HostelSupportRole;
  mobile: string;
  aadharNumber: string;
  photoUrl?: string;
  fatherName?: string;
  dateOfJoining?: string;
  address?: string;
  spouseGuardianName?: string;
  spouseGuardianPhone?: string;
  blockId: string;
  /** Dynamic assignment kept separate from personal profile fields. */
  assignment: HostelCaretakerAssignment;
  active: boolean;
  createdByUid: string;
  createdByName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface HostelCaretakerLeave {
  id: string;
  blockId: string;
  caretakerId: string;
  caretakerName: string;
  caretakerRole: HostelSupportRole;
  replacementId: string;
  replacementName: string;
  /** YYYY-MM-DD (IST) */
  fromDate: string;
  /** YYYY-MM-DD (IST) */
  toDate: string;
  reason: string;
  status: "ACTIVE" | "ENDED";
  recordedByUid: string;
  recordedByName: string;
  createdAtMs: number;
  endedAtMs?: number;
}

export type HostelAttendanceStatus = "IN" | "OUT";

export interface HostelAttendanceRecord {
  /** `${date}__${collegeId}__${studentId}` */
  id: string;
  /** YYYY-MM-DD (IST) */
  date: string;
  collegeId: string;
  studentId: string;
  name: string;
  regdNo: string;
  blockId: string;
  roomId: string;
  bedNo: number;
  status: HostelAttendanceStatus;
  source: "PASSKEY" | "WARDEN";
  markedAtMs: number;
  markedByUid: string;
  markedByName: string;
  markedByRole: "STUDENT" | "WARDEN";
  onBehalfOfCaretakerId?: string;
  onBehalfOfCaretakerName?: string;
  note?: string;
  coords?: { latitude: number; longitude: number };
}

export type HostelAssetRequestType = "DAMAGED_REPLACEMENT" | "NEW_REQUIREMENT" | "REPAIR";
export type HostelAssetRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "FULFILLED";

export interface HostelAssetEvent {
  atMs: number;
  byUid: string;
  byName: string;
  summary: string;
}

export interface HostelAsset {
  id: string;
  blockId: string;
  roomId?: string;
  roomNo?: string;
  name: string;
  totalCount: number;
  damagedCount: number;
  notes?: string;
  createdByUid: string;
  createdByName: string;
  createdAtMs: number;
  updatedAtMs: number;
  history: HostelAssetEvent[];
}

export interface HostelAssetRequest {
  id: string;
  blockId: string;
  assetId?: string;
  assetName: string;
  requestType: HostelAssetRequestType;
  quantity: number;
  reason: string;
  status: HostelAssetRequestStatus;
  requestedByUid: string;
  requestedByName: string;
  requestedAtMs: number;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedByRole?: string;
  reviewedAtMs?: number;
  reviewNote?: string;
  fulfilledAtMs?: number;
  fulfilledByName?: string;
}

export type HostelIncidentStatus = "OPEN" | "RESOLVED";

export interface HostelIncidentStudent {
  studentId: string;
  studentName: string;
  regdNo: string;
  department: string;
  course: string;
  year: number | null;
  blockId: string;
  blockName: string;
  roomId: string;
  roomNo: string;
  floor: number | null;
  bedNo: number | null;
}

export interface HostelIncidentReport {
  id: string;
  /** YYYY-MM-DD (IST) */
  date: string;
  time?: string;
  collegeId: string;
  collegeName: string;
  /** Primary student (first selected) kept for backward compatibility with single-student views/queries. */
  studentId: string;
  studentName: string;
  regdNo: string;
  department: string;
  course: string;
  year: number | null;
  blockId: string;
  blockName: string;
  roomId: string;
  roomNo: string;
  floor: number | null;
  bedNo: number | null;
  /** All students involved in this incident (1 or more). */
  students?: HostelIncidentStudent[];
  studentIds?: string[];
  blockIds?: string[];
  otherPersons?: string;
  category?: string;
  whatHappened: string;
  actionTaken: string;
  status: HostelIncidentStatus;
  recordedByUid: string;
  recordedByName: string;
  createdAtMs: number;
  updatedAtMs: number;
}
