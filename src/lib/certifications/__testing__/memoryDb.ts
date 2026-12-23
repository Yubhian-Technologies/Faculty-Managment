// A small in-memory Firestore for the certificate tests: just what the certificate code calls (documents, simple
// where / orderBy / limit queries, batches, and transactions that apply their writes when the callback returns).
// NOTE: it is single-threaded and its transactions are NOT isolated from each other, so it proves the rules a
// second attempt runs into (state checks, uniqueness) but not true parallel races - those need the Firestore
// emulator (see the *.emulator.test.ts files).

// ─── In-memory Firestore (just what the flow uses) ──────────────────────────────────
type Data = Record<string, unknown>;
export const store = new Map<string, Data>();
let auto = 0;
export const resetAuto = () => { auto = 0; };
const clone = <T,>(v: T): T => structuredClone(v);
const getField = (d: Data | undefined, path: string) => path.split(".").reduce<unknown>((o, k) => (o as Data | undefined)?.[k], d);
const snap = (path: string) => {
  const data = store.get(path);
  return { exists: data !== undefined, id: path.split("/").pop()!, ref: docRef(path), data: () => (data ? clone(data) : undefined), get: (f: string) => getField(data, f) };
};
function docRef(path: string): Data {
  return {
    path, id: path.split("/").pop()!,
    get: async () => snap(path),
    set: async (d: Data, o?: { merge?: boolean }) => { store.set(path, o?.merge ? { ...(store.get(path) ?? {}), ...clone(d) } : clone(d)); },
    update: async (d: Data) => { store.set(path, { ...(store.get(path) ?? {}), ...clone(d) }); },
    delete: async () => { store.delete(path); },
    collection: (n: string) => colRef(`${path}/${n}`),
  };
}
function query(path: string, filters: [string, string, unknown][], lim?: number, order?: [string, string]): Data {
  const run = () => {
    let rows = [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(k));
    for (const [f, op, v] of filters) {
      rows = rows.filter((r) => { const x = getField(r.data(), f); return op === "array-contains" ? Array.isArray(x) && x.includes(v) : x === v; });
    }
    if (order) rows.sort((a, b) => String(getField(a.data(), order[0])).localeCompare(String(getField(b.data(), order[0]))) * (order[1] === "desc" ? -1 : 1));
    if (lim) rows = rows.slice(0, lim);
    return { docs: rows, empty: rows.length === 0, size: rows.length };
  };
  return {
    where: (f: string, op: string, v: unknown) => query(path, [...filters, [f, op, v]], lim, order),
    limit: (n: number) => query(path, filters, n, order),
    orderBy: (f: string, dir = "asc") => query(path, filters, lim, [f, dir]),
    select: () => query(path, filters, lim, order),
    get: async () => run(),
  };
}
function colRef(path: string): Data {
  return {
    ...query(path, []),
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    add: async (d: Data) => { const id = `auto${++auto}`; store.set(`${path}/${id}`, clone(d)); return docRef(`${path}/${id}`); },
  };
}
const writer = (writes: (() => void)[]) => ({
  get: async (ref: { path: string }) => snap(ref.path),
  set: (ref: { path: string }, d: Data, o?: { merge?: boolean }) => writes.push(() => store.set(ref.path, o?.merge ? { ...(store.get(ref.path) ?? {}), ...clone(d) } : clone(d))),
  create: (ref: { path: string }, d: Data) => { if (store.has(ref.path)) throw new Error(`ALREADY_EXISTS ${ref.path}`); writes.push(() => store.set(ref.path, clone(d))); },
  update: (ref: { path: string }, d: Data) => { if (!store.has(ref.path)) throw new Error(`NOT_FOUND ${ref.path}`); writes.push(() => store.set(ref.path, { ...(store.get(ref.path) ?? {}), ...clone(d) })); },
});
export const db = {
  collection: (n: string) => colRef(n),
  getAll: async (...refs: { path: string }[]) => refs.map((r) => snap(r.path)),
  batch: () => { const writes: (() => void)[] = []; return { ...writer(writes), commit: async () => writes.forEach((w) => w()) }; },
  runTransaction: async <T,>(fn: (tx: unknown) => Promise<T>) => { const writes: (() => void)[] = []; const out = await fn(writer(writes)); writes.forEach((w) => w()); return out; },
};
