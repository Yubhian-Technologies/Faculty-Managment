// Pure planning for scripts/attach-basic-science-subdepartments.mjs (no Firestore here, so tests can run it on a snapshot).
// Builds ONE new parent department over existing top-level departments, in the shape VIT's "Basic Science" already has:
// hasSubDepartments, no sections of its own, the branches its children feed (secondaryDepartments + courseScopes) on the
// parent, and each child pointing at it through parentDepartmentId. Nothing about a child changes except that pointer
// (and a stale hasSubDepartments:false key is removed from the children that carry one).
import { createHash } from "node:crypto";

const normName = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const normCode = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, "").toUpperCase();
export const keyDocId = (field, raw) => `${field}_${createHash("sha256").update(field === "name" ? normName(raw) : normCode(raw)).digest("hex").slice(0, 40)}`;

const uniq = (a) => [...new Set(a)];

/**
 * @param departments every department of the college ({id, ...data})
 * @param keys the departmentKeys lock docs ({id, ...})
 * @param spec { parentName, parentCode, childCodes: ["BSE", ...] }
 */
export function planAttach(departments, keys, spec) {
  const errors = [];
  const parentName = spec.parentName.trim();
  const parentCode = spec.parentCode.trim().toUpperCase();
  const children = [];
  for (const code of spec.childCodes) {
    const c = departments.find((d) => normCode(d.code) === normCode(code));
    if (!c) { errors.push(`Child department with code ${code} not found.`); continue; }
    if (c.parentDepartmentId) errors.push(`${c.name} already has a parent department.`);
    if (c.isActive === false) errors.push(`${c.name} is inactive.`);
    children.push(c);
  }
  if (departments.some((d) => normName(d.name) === normName(parentName) || normCode(d.name) === normCode(parentCode))) errors.push(`A department named "${parentName}" already exists.`);
  if (departments.some((d) => normCode(d.code) === normCode(parentCode) || normName(d.code) === normName(parentName))) errors.push(`Short code "${parentCode}" is already used.`);
  const lockNameId = keyDocId("name", parentName), lockCodeId = keyDocId("code", parentCode);
  const stale = (id) => { const k = keys.find((x) => x.id === id); return k && departments.some((d) => d.id === k.departmentId); };
  if (stale(lockNameId)) errors.push("The name lock is already taken.");
  if (stale(lockCodeId)) errors.push("The code lock is already taken.");

  const secondary = uniq(children.flatMap((c) => c.secondaryDepartments ?? []));
  const scopes = {};
  for (const c of children) for (const [cat, s] of Object.entries(c.courseScopes ?? {})) {
    const cur = scopes[cat] ?? { assignedYears: [], secondaryDepartments: [] };
    scopes[cat] = { assignedYears: uniq([...cur.assignedYears, ...(s.assignedYears ?? [])]).sort((a, b) => a - b), secondaryDepartments: uniq([...cur.secondaryDepartments, ...(s.secondaryDepartments ?? [])]) };
  }
  const parentDoc = {
    name: parentName,
    code: parentCode,
    hodUid: "",
    hodName: "",
    isActive: true,
    hasSubDepartments: true,
    // A department that only organises its sub-departments and houses no section of its own (types/core.ts).
    parentRunsOwnSections: false,
    ...(secondary.length ? { secondaryDepartments: secondary } : {}),
    ...(Object.keys(scopes).length ? { courseScopes: scopes } : {}),
  };
  const childUpdates = children.map((c) => ({ id: c.id, name: c.name, code: c.code, set: {}, parentDepartmentFromId: undefined }));
  const staleFlags = children.filter((c) => c.hasSubDepartments === false).map((c) => ({ id: c.id, name: c.name, field: "hasSubDepartments", value: false }));
  return { errors, parentDoc, children: childUpdates, staleFlags, locks: [{ id: lockNameId, data: { field: "name" } }, { id: lockCodeId, data: { field: "code" } }] };
}

/** The department list as it will be after the plan (parent given its new id) - for before/after comparison. */
export function applyPlan(departments, plan, parentId) {
  const flagged = new Set(plan.staleFlags.map((f) => f.id));
  const kids = new Set(plan.children.map((c) => c.id));
  const next = departments.map((d) => {
    if (!kids.has(d.id)) return d;
    const copy = { ...d, parentDepartmentId: parentId };
    if (flagged.has(d.id)) delete copy.hasSubDepartments;
    return copy;
  });
  next.push({ id: parentId, collegeId: departments[0]?.collegeId, ...plan.parentDoc });
  return next;
}
