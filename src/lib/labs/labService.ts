import type { Firestore } from "firebase-admin/firestore";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { loadDepartmentIndex } from "@/lib/departments/stampIds";
import { resolveDepartmentId, type DepartmentIndex } from "@/lib/departments/resolve";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { MAX_LAB_NAME_LENGTH, type Lab, type LabRoleDefinition, type LabRoleSettings, type LabStaffAssignment } from "@/types";
import { cleanSharedWith, computeVisibleTo, labDisplayName, labNameKey, normalizeLabName, validateStaff } from "@/lib/labs/labRules";
import { validateRoleDefinitions } from "@/lib/labs/roles";
import { grantAllows, FORBIDDEN_DEPARTMENT, type DepartmentGrant } from "@/lib/labs/labAccess";
import { getLab, labRoleSettingsCollection, labsCollection, listLabs, loadRoles, resolvePeopleNames, slotsUsingLab } from "@/lib/labs/labStore";
import type { CreateLabInput, SaveRolesInput, UpdateLabInput } from "@/lib/labs/schemas";

// The business rules for creating and changing labs, roles and their staff. The routes authenticate, parse and map
// the result to HTTP; Firestore access is in labStore.ts and the pure rules in labRules.ts / roles.ts. Every failure
// is a plain {ok:false, status, error} so a route never has to know which rule said no.

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): { ok: false; status: number; error: string } => ({ ok: false, status, error });
const ok = <T,>(value: T): ServiceResult<T> => ({ ok: true, value });

interface Actor { collegeId: string; uid: string; grant: DepartmentGrant }

/** A department by name / id / code, or the message to show when it cannot be found. */
function resolveDepartment(index: DepartmentIndex, raw: string): { id: string; name: string } | { error: string } {
  const r = resolveDepartmentId(index, raw);
  return r.ok ? { id: r.id, name: r.name } : { error: `Department "${raw}" not found. Select a department from the list.` };
}

async function checkNameFree(db: Firestore, collegeId: string, department: string, name: string, exceptLabId?: string): Promise<boolean> {
  const siblings = await listLabs(db, collegeId, { departments: [department], includeInactive: true });
  const key = labNameKey(name);
  return !siblings.some((l) => l.department === department && l.id !== exceptLabId && labNameKey(l.name) === key);
}

/** Staff entries checked against the department's roles, with each person's real name read back from their record. */
async function buildStaff(db: Firestore, collegeId: string, departmentId: string | null, input: CreateLabInput["staff"]): Promise<ServiceResult<LabStaffAssignment[]>> {
  const { roles } = await loadRoles(db, collegeId, departmentId);
  const checked = validateStaff(input, roles);
  if (!checked.ok) return fail(400, checked.error);
  const names = await resolvePeopleNames(db, collegeId, checked.staff.map((s) => ({ type: s.personType, id: s.personId })));
  for (const s of checked.staff) {
    const real = names.get(`${s.personType}|${s.personId}`);
    if (!real) return fail(400, `${s.personName || "A selected person"} was not found, or has left. Select another person for ${s.roleLabel}.`);
    s.personName = real;
  }
  return ok(checked.staff);
}

function sharedNames(index: DepartmentIndex, owner: string, requested: readonly string[]): ServiceResult<string[]> {
  const names: string[] = [];
  for (const raw of requested) {
    const dept = resolveDepartment(index, raw);
    if ("error" in dept) return fail(400, dept.error);
    names.push(dept.name);
  }
  return ok(cleanSharedWith(owner, names));
}

function checkName(raw: string): { name: string } | { error: string } {
  const name = normalizeLabName(raw);
  if (!name) return { error: "Enter the lab name." };
  if (name.length > MAX_LAB_NAME_LENGTH) return { error: `The lab name can be at most ${MAX_LAB_NAME_LENGTH} characters.` };
  return { name };
}

export async function createLab(db: Firestore, actor: Actor, input: CreateLabInput): Promise<ServiceResult<Lab>> {
  const named = checkName(input.name);
  if ("error" in named) return fail(400, named.error);

  const index = await loadDepartmentIndex(db, actor.collegeId);
  const owner = resolveDepartment(index, input.department);
  if ("error" in owner) return fail(400, owner.error);
  if (!grantAllows(actor.grant, owner.name)) return fail(403, FORBIDDEN_DEPARTMENT);

  const shared = sharedNames(index, owner.name, input.sharedWith);
  if (!shared.ok) return shared;
  const staff = await buildStaff(db, actor.collegeId, owner.id, input.staff);
  if (!staff.ok) return staff;

  const col = labsCollection(db, actor.collegeId);
  const ref = col.doc();
  const now = new Date();
  const doc: Omit<Lab, "id"> = {
    collegeId: actor.collegeId,
    name: named.name,
    ...(input.roomCode?.trim() ? { roomCode: input.roomCode.trim() } : {}),
    department: owner.name,
    departmentId: owner.id,
    sharedWith: shared.value,
    visibleTo: computeVisibleTo(owner.name, shared.value),
    ...(input.capacity ? { capacity: input.capacity } : {}),
    staff: staff.value,
    isActive: true,
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    createdAt: now, updatedAt: now, createdBy: actor.uid, updatedBy: actor.uid,
  };

  // The name check and the write are one transaction, so two HODs adding "Juniper Lab" together cannot both win.
  const taken = await db.runTransaction(async (tx) => {
    const same = await tx.get(col.where("department", "==", owner.name));
    const key = labNameKey(named.name);
    if (same.docs.some((d) => labNameKey(String((d.data() as { name?: string }).name ?? "")) === key)) return true;
    tx.create(ref, doc);
    return false;
  });
  if (taken) return fail(409, `${owner.name} already has a lab named "${named.name}". Use a different name.`);
  return ok({ id: ref.id, ...doc });
}

/** Departments (other than the owner) that still have classes in this lab. */
async function departmentsStillUsing(db: Firestore, collegeId: string, labId: string): Promise<Set<string>> {
  const docs = await slotsUsingLab(db, collegeId, labId);
  return new Set(docs.map((d) => String((d.data() as { department?: string }).department ?? "")).filter(Boolean));
}

export async function updateLab(db: Firestore, actor: Actor, labId: string, input: UpdateLabInput): Promise<ServiceResult<Lab>> {
  const lab = await getLab(db, actor.collegeId, labId);
  if (!lab || lab.collegeId !== actor.collegeId) return fail(404, "Lab not found. It may have been deleted.");
  if (!grantAllows(actor.grant, lab.department)) return fail(403, FORBIDDEN_DEPARTMENT);

  const patch: Record<string, unknown> = {};
  const next: Lab = { ...lab };

  if (input.name !== undefined) {
    const named = checkName(input.name);
    if ("error" in named) return fail(400, named.error);
    if (labNameKey(named.name) !== labNameKey(lab.name) && !(await checkNameFree(db, actor.collegeId, lab.department, named.name, lab.id))) {
      return fail(409, `${lab.department} already has a lab named "${named.name}". Use a different name.`);
    }
    next.name = named.name;
    patch.name = named.name;
  }
  if (input.roomCode !== undefined) {
    const code = input.roomCode.trim();
    next.roomCode = code || undefined;
    patch.roomCode = code ? code : null;
  }
  if (input.capacity !== undefined) patch.capacity = input.capacity ?? null;
  if (input.notes !== undefined) patch.notes = input.notes.trim() || null;
  if (input.isActive !== undefined) patch.isActive = input.isActive;

  if (input.sharedWith !== undefined) {
    const index = await loadDepartmentIndex(db, actor.collegeId);
    const shared = sharedNames(index, lab.department, input.sharedWith);
    if (!shared.ok) return shared;
    const removed = lab.sharedWith.filter((d) => !shared.value.includes(d));
    if (removed.length > 0) {
      const using = await departmentsStillUsing(db, actor.collegeId, lab.id);
      const blocking = removed.filter((d) => using.has(d));
      if (blocking.length > 0) {
        return fail(409, `${blocking.join(", ")} still ${blocking.length === 1 ? "has" : "have"} classes in this lab. Move those classes to another lab before removing the department.`);
      }
    }
    next.sharedWith = shared.value;
    patch.sharedWith = shared.value;
    patch.visibleTo = computeVisibleTo(lab.department, shared.value);
  }

  if (input.staff !== undefined) {
    const staff = await buildStaff(db, actor.collegeId, lab.departmentId, input.staff);
    if (!staff.ok) return staff;
    next.staff = staff.value;
    patch.staff = staff.value;
  }

  if (Object.keys(patch).length === 0) return ok(lab);
  patch.updatedAt = new Date();
  patch.updatedBy = actor.uid;
  await labsCollection(db, actor.collegeId).doc(lab.id).update(patch);

  // Slots carry the lab's display name as `classroom` (so every timetable view shows it with no other change): keep
  // those copies in step when the name or room code changes.
  if (labDisplayName(next) !== labDisplayName(lab)) await renameInSlots(db, actor.collegeId, lab.id, labDisplayName(next));
  return ok({ ...next, ...(patch as Partial<Lab>) });
}

async function renameInSlots(db: Firestore, collegeId: string, labId: string, display: string): Promise<void> {
  const docs = await slotsUsingLab(db, collegeId, labId);
  if (docs.length === 0) return;
  const batch = new ChunkedBatch(db);
  for (const d of docs) batch.update(d.ref, { classroom: display });
  await batch.commit();
  expireFacultySlots(collegeId);
}

export async function deleteLab(db: Firestore, actor: Actor, labId: string): Promise<ServiceResult<{ deleted: true }>> {
  const lab = await getLab(db, actor.collegeId, labId);
  if (!lab) return fail(404, "Lab not found. It may have been deleted.");
  if (!grantAllows(actor.grant, lab.department)) return fail(403, FORBIDDEN_DEPARTMENT);
  const used = await slotsUsingLab(db, actor.collegeId, lab.id, 1);
  if (used.length > 0) return fail(409, "This lab is used in the timetable. Deactivate it instead, or move its classes to another lab first.");
  await labsCollection(db, actor.collegeId).doc(lab.id).delete();
  return ok({ deleted: true });
}

export async function saveRoles(db: Firestore, actor: Actor, input: SaveRolesInput): Promise<ServiceResult<{ roles: LabRoleDefinition[] }>> {
  const index = await loadDepartmentIndex(db, actor.collegeId);
  const dept = resolveDepartment(index, input.department);
  if ("error" in dept) return fail(400, dept.error);
  if (!grantAllows(actor.grant, dept.name)) return fail(403, FORBIDDEN_DEPARTMENT);

  const checked = validateRoleDefinitions(input.roles);
  if (!checked.ok) return fail(400, checked.error);

  // A role cannot be removed while a lab still names someone in it: the person would vanish from that lab.
  const labs = await listLabs(db, actor.collegeId, { departments: [dept.name], includeInactive: true });
  const owned = labs.filter((l) => l.department === dept.name);
  const keep = new Set(checked.roles.map((r) => r.key));
  const stillUsed = new Map<string, number>();
  for (const l of owned) for (const s of l.staff) if (!keep.has(s.roleKey)) stillUsed.set(s.roleLabel, (stillUsed.get(s.roleLabel) ?? 0) + 1);
  if (stillUsed.size > 0) {
    const [label, count] = [...stillUsed.entries()][0];
    return fail(409, `${label} is still assigned in ${count} ${count === 1 ? "assignment" : "assignments"}. Remove those people from the labs before deleting the role.`);
  }

  const settings: LabRoleSettings = { departmentId: dept.id, department: dept.name, roles: checked.roles, updatedAt: new Date(), updatedBy: actor.uid };
  await labRoleSettingsCollection(db, actor.collegeId).doc(dept.id).set(settings);

  // A renamed role keeps its key; refresh the label copy on each lab that uses it.
  const labelOf = new Map(checked.roles.map((r) => [r.key, r.label]));
  const batch = new ChunkedBatch(db);
  let writes = 0;
  for (const l of owned) {
    if (!l.staff.some((s) => labelOf.get(s.roleKey) !== s.roleLabel)) continue;
    batch.update(labsCollection(db, actor.collegeId).doc(l.id), { staff: l.staff.map((s) => ({ ...s, roleLabel: labelOf.get(s.roleKey) ?? s.roleLabel })) });
    writes++;
  }
  if (writes > 0) await batch.commit();
  return ok({ roles: checked.roles });
}

/**
 * Checks that `department` may use `labId` in its timetable and returns what a slot stores. Used by every writer of
 * timetable slots, so the "may this department use this lab" rule lives in one place.
 */
export async function resolveLabForSlot(db: Firestore, collegeId: string, labId: string, department: string): Promise<ServiceResult<{ labId: string; labName: string; classroom: string }>> {
  const lab = await getLab(db, collegeId, labId);
  if (!lab) return fail(400, "Select a lab from the list. The chosen lab was not found.");
  if (!lab.isActive) return fail(400, `${lab.name} is inactive. Select another lab.`);
  if (lab.department !== department && !lab.sharedWith.includes(department)) {
    return fail(403, `${lab.name} is not available to ${department}. Ask the ${lab.department} HOD to share it.`);
  }
  return ok({ labId: lab.id, labName: lab.name, classroom: labDisplayName(lab) });
}
