// Theatre module: hostel movie shows, seat booking, QR tickets, food orders.
// Times are epoch milliseconds (UTC). All colleges are IST.

export type ShowAudience = "BOYS" | "GIRLS";
export type ShowStatus = "DRAFT" | "OPEN" | "CLOSED" | "CANCELLED";
export type TicketStatus = "ACTIVE" | "USED" | "CANCELLED";
export type FoodOrderStatus = "PLACED" | "PREPARING" | "DELIVERED" | "CANCELLED";

export interface TheatreShow {
  id: string;
  movieName: string;
  posterUrl: string;
  audience: ShowAudience;
  startsAtMs: number;
  endsAtMs: number;
  rows: number;
  /** Seats in the first row (A); also the width of any row without its own count. */
  seatsPerRow: number;
  /** Seats in each row, A first (e.g. 12, 14, 12, 14 ...). Shows saved before this existed have none: every row then has `seatsPerRow`. */
  rowSeats?: number[];
  blockedSeats: string[];
  maxSeatsPerStudent: number;
  /** When scanning starts (epoch ms); absent on older shows. */
  entryOpensAtMs?: number;
  /** Students may cancel until this time (epoch ms); absent on older shows. */
  cancelUntilMs?: number;
  /** When food ordering opens (epoch ms); absent on older shows. */
  foodOpensAtMs?: number;
  /** False when no food is served at this show (absent = served). */
  foodAvailable?: boolean;
  /** Total minutes the show was pushed back (absent = on time), the start it was first set for, and the latest reason. */
  delayedByMin?: number;
  originalStartsAtMs?: number;
  delayReason?: string;
  status: ShowStatus;
  /** True when the show closed itself because every seat was taken (it reopens if a seat frees up); false once the admin sets a status. */
  autoClosed?: boolean;
  bookedCount: number;
  createdByUid: string;
  createdByName: string;
  createdAtMs: number;
}

export interface TheatreTicket {
  id: string;
  showId: string;
  seatId: string;
  studentId: string;
  studentName: string;
  rollNumber: string;
  code: string;
  status: TicketStatus;
  createdAtMs: number;
  usedAtMs?: number;
  usedByName?: string;
  cancelledAtMs?: number;
}

export interface TheatreFoodItem {
  id: string;
  name: string;
  price: number;
  available: boolean;
  /** Optional photo; without one the item shows an icon picked from its name. */
  imageUrl?: string;
}

export interface TheatreFoodLine {
  itemId: string;
  name: string;
  price: number;
  quantity: number;
}

export interface TheatreFoodOrder {
  id: string;
  showId: string;
  ticketId: string;
  seatId: string;
  studentId: string;
  /** The student's login, so status updates can be sent to them. Older orders have none. */
  studentUid?: string;
  studentName: string;
  lines: TheatreFoodLine[];
  total: number;
  status: FoodOrderStatus;
  createdAtMs: number;
  updatedAtMs: number;
}
