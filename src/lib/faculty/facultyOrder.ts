// The order an HOD arranged their department's faculty list in.
//
// Stored as ONE document per department: colleges/{c}/facultyOrders/{departmentId} = { order: facultyId[], ... }.
// Nothing is kept in step when people join, leave or move: ids that no longer belong are ignored on read, and a member the
// order doesn't name sits after the named ones in the default order (see compareOrderRank in listOrder.ts).
// A department with no document has no custom order - every list falls back to the default.

import type { Firestore } from "firebase-admin/firestore";
import { arrangeByDepartmentOrder } from "./listOrder";

export const FACULTY_ORDER_COLLECTION = "facultyOrders";
export const MAX_FACULTY_ORDER = 500;

export function facultyOrderRef(db: Firestore, collegeId: string, departmentId: string) {
  return db.collection("colleges").doc(collegeId).collection(FACULTY_ORDER_COLLECTION).doc(departmentId);
}

/**
 * The ids to keep, in the order given: strings only, each once, only ones in `validIds`.
 * Null when the input is not an array or is over the cap (the caller answers 400).
 */
export function cleanFacultyOrder(input: unknown, validIds: ReadonlySet<string>): string[] | null {
  if (!Array.isArray(input) || input.length > MAX_FACULTY_ORDER * 2) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of input) {
    if (typeof v !== "string" || !validIds.has(v) || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out.length <= MAX_FACULTY_ORDER ? out : null;
}

type Row = { id: string; department?: unknown; departmentId?: unknown; orderRank?: number };

/** Every arranged department's order, keyed by the department's NAME: { "CSE" => [facultyId, ...] }. One cheap read when nothing was ever arranged. */
export async function loadArrangedOrders(db: Firestore, collegeId: string): Promise<Map<string, string[]>> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const orders = await collegeRef.collection(FACULTY_ORDER_COLLECTION).get();
  const out = new Map<string, string[]>();
  if (orders.empty) return out;
  const depts = await collegeRef.collection("departments").select("name").get();
  const nameById = new Map(depts.docs.map((d) => [d.id, String((d.data() as { name?: unknown }).name ?? "").trim()]));
  for (const d of orders.docs) {
    const name = nameById.get(d.id);
    const order = (d.data() as { order?: unknown }).order;
    if (name && Array.isArray(order)) out.set(name, order.filter((v): v is string => typeof v === "string"));
  }
  return out;
}

/**
 * The server side of "follow the arranged order": `rows` (already in the list's own order, by name or department then name)
 * come back with each arranged department's people in its arranged order (see arrangeByDepartmentOrder). `facultyId` is the
 * person's facultyMembers id - the id the arrangement stores. A list that only knows the person's login (`userUid`) passes that
 * instead and the id is looked up (one read of the faculty list, made only when some department has an arrangement); a row
 * with neither counts as not named. Display-only: a failed read leaves the list exactly as it was.
 */
export async function arrangeFacultyRows<T>(
  db: Firestore,
  collegeId: string,
  rows: T[],
  get: (row: T) => { department?: unknown; facultyId?: string; userUid?: string; group?: unknown },
): Promise<T[]> {
  try {
    const orders = await loadArrangedOrders(db, collegeId);
    if (orders.size === 0) return rows;
    let facultyIdByUid: Map<string, string> | undefined;
    if (rows.some((r) => { const g = get(r); return !g.facultyId && g.userUid; })) {
      const people = await db.collection("colleges").doc(collegeId).collection("facultyMembers").select("userUid").get();
      facultyIdByUid = new Map(people.docs.flatMap((d) => { const u = (d.data() as { userUid?: unknown }).userUid; return typeof u === "string" && u ? [[u, d.id] as [string, string]] : []; }));
    }
    return arrangeWithOrders(rows, orders, get, facultyIdByUid);
  } catch (err) {
    console.error("[facultyOrder] arrange", err);
    return rows;
  }
}

/** loadArrangedOrders for a caller that must never fail because of it: no orders (= the list's own order) when the read fails. */
export async function loadArrangedOrdersSafe(db: Firestore, collegeId: string): Promise<Map<string, string[]>> {
  try {
    return await loadArrangedOrders(db, collegeId);
  } catch (err) {
    console.error("[facultyOrder] load", err);
    return new Map();
  }
}

/** A person's position in their department's arranged order (the length when the order doesn't name them); undefined while the department has none. */
export function orderRankOf(orders: Map<string, string[]>, department: unknown, facultyId: string | undefined): number | undefined {
  const dept = typeof department === "string" ? department.trim() : "";
  const order = orders.get(dept);
  if (!order) return undefined;
  const i = facultyId ? order.indexOf(facultyId) : -1;
  return i >= 0 ? i : order.length;
}

/**
 * Each listed person's position in their department's arranged order, by login uid - for a picker that merges many
 * departments and lets its own screen order them. People of a department nobody arranged get no entry. Display-only:
 * a failed read gives no ranks (the list's own order stands). One cheap read when nothing was ever arranged.
 */
export async function orderRanksByUid(db: Firestore, collegeId: string, people: { uid: string; department?: unknown }[]): Promise<Map<string, number>> {
  const ranks = new Map<string, number>();
  try {
    const orders = await loadArrangedOrders(db, collegeId);
    if (orders.size === 0) return ranks;
    const snap = await db.collection("colleges").doc(collegeId).collection("facultyMembers").select("userUid").get();
    const idByUid = new Map(snap.docs.flatMap((d) => { const u = (d.data() as { userUid?: unknown }).userUid; return typeof u === "string" && u ? [[u, d.id] as [string, string]] : []; }));
    for (const p of people) {
      const rank = orderRankOf(orders, p.department, idByUid.get(p.uid));
      if (rank !== undefined) ranks.set(p.uid, rank);
    }
  } catch (err) {
    console.error("[facultyOrder] ranks", err);
  }
  return ranks;
}

/**
 * arrangeFacultyRows once the orders are in hand - for a caller that builds many small lists (one per period, per section ...)
 * and loads the orders a single time. `facultyIdByUid` resolves rows that only carry a login uid.
 */
export function arrangeWithOrders<T>(
  rows: T[],
  orders: Map<string, string[]>,
  get: (row: T) => { department?: unknown; facultyId?: string; userUid?: string; group?: unknown },
  facultyIdByUid?: Map<string, string>,
): T[] {
  if (orders.size === 0) return rows;
  const position = new Map<string, Map<string, number>>();
  for (const [name, order] of orders) position.set(name, new Map(order.map((id, i) => [id, i])));
  return arrangeByDepartmentOrder(rows, (row) => {
    const g = get(row);
    const dept = typeof g.department === "string" ? g.department.trim() : "";
    const pos = position.get(dept);
    if (!pos) return { department: dept, group: g.group };
    const id = g.facultyId ?? (g.userUid ? facultyIdByUid?.get(g.userUid) : undefined);
    return { department: dept, group: g.group, rank: id ? (pos.get(id) ?? orders.get(dept)!.length) : orders.get(dept)!.length };
  });
}

/**
 * Stamps `orderRank` on rows whose department has an arranged order: the position in that order, and the list length
 * for a member the order doesn't name (so they tie, and the default order sorts them). Departments with no order get
 * nothing. Reads: one batched read of the order documents, plus one name lookup only for a department no row has an id for.
 * Display-only and additive; a failure leaves the rows untouched (the caller's default order stands).
 */
export async function stampFacultyOrderRanks(db: Firestore, collegeId: string, rows: Row[]): Promise<void> {
  try {
    const idByName = new Map<string, string>();
    const unresolved = new Set<string>();
    for (const r of rows) {
      const name = typeof r.department === "string" ? r.department.trim() : "";
      if (!name || idByName.has(name)) continue;
      if (typeof r.departmentId === "string" && r.departmentId) idByName.set(name, r.departmentId);
      else unresolved.add(name);
    }
    for (const n of idByName.keys()) unresolved.delete(n);
    if (unresolved.size > 0) {
      const snap = await db.collection("colleges").doc(collegeId).collection("departments")
        .where("name", "in", Array.from(unresolved).slice(0, 30)).select("name").get();
      for (const d of snap.docs) idByName.set((d.data() as { name: string }).name, d.id);
    }
    if (idByName.size === 0) return;

    const entries = Array.from(idByName);
    const snaps = await db.getAll(...entries.map(([, id]) => facultyOrderRef(db, collegeId, id)));
    const orderByName = new Map<string, string[]>();
    snaps.forEach((s, i) => {
      const order = (s.data() as { order?: unknown } | undefined)?.order;
      if (Array.isArray(order)) orderByName.set(entries[i][0], order.filter((v): v is string => typeof v === "string"));
    });
    if (orderByName.size === 0) return;

    const position = new Map<string, Map<string, number>>();
    for (const [name, order] of orderByName) position.set(name, new Map(order.map((id, i) => [id, i])));
    for (const r of rows) {
      const name = typeof r.department === "string" ? r.department.trim() : "";
      const pos = position.get(name);
      if (pos) r.orderRank = pos.get(r.id) ?? orderByName.get(name)!.length;
    }
  } catch (err) {
    console.error("[facultyOrder] stamp", err);
  }
}
