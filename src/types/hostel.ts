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
