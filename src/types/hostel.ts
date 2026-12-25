import type { CampusLocation } from "@/lib/attendance/geofence";

// Hostel (lib/hostel). Everything lives under locations/{locationId}/ - a block is shared by the colleges of the location.
export type HostelGender = "BOYS" | "GIRLS";

export interface HostelBlock {
  id: string;
  name: string;
  /** Short code shown on lists, e.g. "A". Unique within the location. */
  code: string;
  gender: HostelGender;
  /** Campus zone / area name assigned to this block, e.g. "North Campus". */
  area?: string;
  /** Number of floors including the ground floor (floor numbers 0 .. floors - 1). */
  floors: number;
  /** Colleges assigned to use this block (empty/omitted = shared across location colleges). */
  collegeIds?: string[];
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
  markedDamagedOnRequest?: number;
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

export interface HostelIncidentActionEntry {
  atMs: number;
  byUid: string;
  byName: string;
  byRole: string;
  actionTaken: string;
  status: HostelIncidentStatus;
}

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
  actionHistory?: HostelIncidentActionEntry[];
  resolvedAtMs?: number | null;
  resolvedByUid?: string | null;
  resolvedByName?: string | null;
  resolvedByRole?: string | null;
  recordedByUid: string;
  recordedByName: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface HostelAcademicYearEntry {
  /** Deterministic id for the (academicYear, collegeId, studyYear, blockIds) rule */
  id: string;
  academicYear: string;
  collegeId: string;
  collegeName: string;
  /** 0 = All Years, 1..4 = 1st Year .. 4th Year */
  studyYear: number;
  /** Empty = All Hostel Blocks; non-empty = specific hostel block IDs */
  blockIds?: string[];
  /** Block display names matching `blockIds` */
  blockNames?: string[];
  /** YYYY-MM-DD (IST) */
  openDate: string;
  /** YYYY-MM-DD (IST) */
  closingDate: string;
  note?: string;
  updatedByUid: string;
  updatedByName: string;
  updatedAtMs: number;
}

export interface HostelNotice {
  id: string;
  title: string;
  message: string;
  /** Empty = All Hostel Blocks; non-empty = targeted block IDs. */
  blockIds: string[];
  blockNames: string[];
  pinned?: boolean;
  postedByUid: string;
  postedByName: string;
  postedByRole: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface HostelRule {
  id: string;
  title: string;
  description: string;
  category?: string;
  /** Empty = General (all blocks); non-empty = specific blockId. */
  blockId: string;
  blockName: string;
  order: number;
  active: boolean;
  updatedByUid: string;
  updatedByName: string;
  updatedByRole: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface HostelRepAttendeeSnapshot {
  repId: string;
  collegeId: string;
  studentId: string;
  studentUid?: string;
  name: string;
  regdNo: string;
  blockId: string;
  blockName: string;
  attended: boolean;
}

export interface HostelRepMeeting {
  id: string;
  title: string;
  /** YYYY-MM-DD (IST) */
  date: string;
  /** HH:MM or readable time */
  time: string;
  venue: string;
  agenda?: string;
  /** Empty = All Blocks; non-empty = specific blockId. */
  blockId: string;
  blockName: string;
  invitedReps: HostelRepAttendeeSnapshot[];
  meetingNotes: string;
  sharedWithAdmin: boolean;
  sharedAtMs?: number | null;
  sharedByUid?: string | null;
  sharedByName?: string | null;
  sharedByRole?: string | null;
  createdByUid: string;
  createdByName: string;
  createdByRole: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type HostelIssueStatus = "PENDING" | "COMPLETED";
export type HostelIssueScope = "ROOM" | "BLOCK";

export interface HostelIssueReport {
  id: string;
  collegeId: string;
  collegeName: string;
  studentId: string;
  studentUid: string;
  studentName: string;
  regdNo: string;
  blockId: string;
  blockName: string;
  roomId: string;
  roomNo: string;
  floor: number | null;
  bedNo: number | null;
  issueScope?: HostelIssueScope;
  locationDetail?: string;
  reportedByRole?: "STUDENT" | "HR";
  category: string;
  title: string;
  description: string;
  status: HostelIssueStatus;
  resolutionNote?: string;
  resolvedByUid?: string | null;
  resolvedByName?: string | null;
  resolvedByRole?: string | null;
  resolvedAtMs?: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export type HostelTempAllocationType = "TRANSIT" | "TEMPORARY";
export type HostelTempAllocationStatus = "ACTIVE" | "COMPLETED" | "CANCELLED";
export type HostelTempFeeStatus = "PENDING" | "PAID";
export type HostelTempRoomSource = "HOSTEL_ROOM" | "GUEST_ROOM";

export interface HostelTempAllocation {
  id: string;
  allocationType: HostelTempAllocationType;
  status: HostelTempAllocationStatus;
  roomSource: HostelTempRoomSource;
  /** Empty for GUEST_ROOM; block ID for HOSTEL_ROOM (Wardens see allocations in their assigned blocks). */
  blockId: string;
  blockName: string;
  /** Empty for GUEST_ROOM; room ID for HOSTEL_ROOM. */
  roomId: string;
  roomNo: string;
  bedNo?: number | null;
  collegeId?: string;
  collegeName?: string;
  studentId?: string;
  studentName: string;
  studentRegdNo: string;
  occupantName: string;
  relationship?: string;
  mobile: string;
  email?: string;
  idProofType?: string;
  idProofNumber?: string;
  guestCount: number;
  address?: string;
  purpose: string;
  /** YYYY-MM-DD (IST) */
  checkInDate: string;
  /** HH:MM (24h) */
  checkInTime: string;
  /** YYYY-MM-DD (IST) */
  checkOutDate: string;
  /** HH:MM (24h) */
  checkOutTime: string;
  actualCheckOutMs?: number | null;
  feeAmount: number;
  feeStatus: HostelTempFeeStatus;
  paymentMode?: string;
  feeReceiptNo?: string;
  feePaidAtMs?: number | null;
  remarks?: string;
  allocatedByUid: string;
  allocatedByName: string;
  allocatedByRole: string;
  createdAtMs: number;
  updatedAtMs: number;
}
