// Lossless JSON encoding of Firestore values for the logical backups (and their restore).
// Plain JSON cannot hold a Timestamp, GeoPoint, reference, bytes or NaN/Infinity, so those are tagged: { "__t": "ts", ... }.
import { Timestamp, GeoPoint, DocumentReference, FieldValue } from "firebase-admin/firestore";

export function encode(v) {
  if (v === null || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0) ? v : { __t: "num", v: Object.is(v, -0) ? "-0" : String(v) };
  if (typeof v === "bigint") return { __t: "big", v: v.toString() };
  if (v === undefined) return undefined;
  if (v instanceof Timestamp) return { __t: "ts", s: v.seconds, n: v.nanoseconds };
  if (v instanceof Date) return { __t: "ts", s: Math.floor(v.getTime() / 1000), n: (v.getTime() % 1000) * 1e6 };
  if (v instanceof GeoPoint) return { __t: "geo", lat: v.latitude, lng: v.longitude };
  if (v instanceof DocumentReference) return { __t: "ref", path: v.path };
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { __t: "bytes", b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map((x) => { const e = encode(x); return e === undefined ? null : e; });
  if (typeof v === "object") {
    if (typeof v.toArray === "function" && v.constructor?.name === "VectorValue") return { __t: "vec", v: v.toArray() };
    const o = {};
    for (const [k, x] of Object.entries(v)) { const e = encode(x); if (e !== undefined) o[k] = e; }
    return o;
  }
  return String(v);
}

export function decode(v, db) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => decode(x, db));
  switch (v.__t) {
    case "ts": return new Timestamp(v.s, v.n);
    case "geo": return new GeoPoint(v.lat, v.lng);
    case "ref": return db.doc(v.path);
    case "bytes": return Buffer.from(v.b64, "base64");
    case "num": return v.v === "-0" ? -0 : Number(v.v);
    case "big": return BigInt(v.v);
    case "vec": return FieldValue.vector(v.v);
    default: { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = decode(x, db); return o; }
  }
}
