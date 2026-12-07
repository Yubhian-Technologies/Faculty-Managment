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
  seatsPerRow: number;
  blockedSeats: string[];
  maxSeatsPerStudent: number;
  status: ShowStatus;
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
  studentName: string;
  lines: TheatreFoodLine[];
  total: number;
  status: FoodOrderStatus;
  createdAtMs: number;
  updatedAtMs: number;
}
