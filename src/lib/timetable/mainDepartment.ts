// The main department behind a sub-department's name, for the HOD signature under a timetable: a section of
// "CSE [AI&ML]" (a sub-department of "Artificial Intelligence") is signed for by the main department's HOD, so it
// prints HOD-AI, not the sub-department's own code. A department with no parent is its own main department.
//
// The department list is kept here as it is read in the browser (`fetchDepartments` feeds it, and a first
// request is made when the signature code runs before any page has), so the synchronous PDF / print builders
// need no extra argument. With nothing known the name is returned as it was - nothing changes.

import { useAuthStore } from "@/store/authStore";

interface DepartmentLike { id: string; name: string; parentDepartmentId?: string | null }

const key = (name: string): string => name.trim().toLowerCase();

let mainOf = new Map<string, string>();
let loaded = false;
let lastAttempt = 0;

/** Remembers each sub-department's top-most parent (by name); call with the college's full department list. */
export function registerDepartments(list: DepartmentLike[] | undefined | null): void {
  if (!Array.isArray(list) || list.length === 0) return;
  const byId = new Map(list.map((d) => [d.id, d]));
  const next = new Map<string, string>();
  for (const d of list) {
    let top: DepartmentLike = d;
    for (let guard = 0; top.parentDepartmentId && byId.has(top.parentDepartmentId) && guard < 10; guard++) top = byId.get(top.parentDepartmentId)!;
    if (top.id !== d.id) next.set(key(d.name), top.name);
  }
  mainOf = next;
  loaded = true;
}

/** The main department's name for a (sub-)department name; the name itself when it has no parent or is unknown. */
export function mainDepartmentName<T extends string | undefined>(name: T): T | string {
  if (!name) return name;
  if (!loaded) kickOffLoad();
  return mainOf.get(key(name)) ?? name;
}

// Students are not allowed the department list, and nobody is before sign-in: asking would only get a 401.
function mayLoad(): boolean {
  const role = useAuthStore.getState().user?.role;
  return !!role && role !== "STUDENT";
}

function kickOffLoad(): void {
  if (typeof window === "undefined" || !mayLoad() || Date.now() - lastAttempt < 30_000) return;
  lastAttempt = Date.now();
  void fetch("/api/college/departments")
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { departments?: DepartmentLike[] } | null) => registerDepartments(j?.departments))
    .catch(() => { /* not signed in yet or offline: the names print as they are */ });
}

// Started on import, or as soon as someone signs in, so the list is usually in before anyone presses Download.
if (typeof window !== "undefined") {
  kickOffLoad();
  useAuthStore.subscribe(() => { if (!loaded) kickOffLoad(); });
}
