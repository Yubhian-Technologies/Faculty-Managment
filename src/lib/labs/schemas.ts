import { z } from "zod";
import { MAX_LAB_NAME_LENGTH, MAX_LAB_ROLES, MAX_LAB_STAFF } from "@/types";

// Request shapes for the lab APIs. Validation of MEANING (does the department exist, is the role valid) is the
// service's job; these only guarantee the types and sizes, so a malformed body never reaches it.

export const staffEntrySchema = z.object({
  roleKey: z.string().min(1).max(60),
  personType: z.enum(["FACULTY", "SUPPORTING_STAFF"]),
  personId: z.string().min(1).max(128),
  // Ignored by the server (it re-reads the real name); accepted so the form can send what it shows.
  personName: z.string().max(160).optional(),
});

const labFields = {
  name: z.string().max(MAX_LAB_NAME_LENGTH * 2),
  roomCode: z.string().max(20).optional(),
  sharedWith: z.array(z.string().max(120)).max(60),
  capacity: z.number().int().min(1).max(1000).nullable().optional(),
  staff: z.array(staffEntrySchema).max(MAX_LAB_STAFF),
  notes: z.string().max(300).optional(),
};

export const createLabSchema = z.object({
  ...labFields,
  department: z.string().min(1).max(120),
  sharedWith: labFields.sharedWith.default([]),
  staff: labFields.staff.default([]),
});
export type CreateLabInput = z.infer<typeof createLabSchema>;

/** Owner department is fixed once a lab exists (its slots and role list belong to it); everything else can change. */
export const updateLabSchema = z.object({ ...labFields, isActive: z.boolean() }).partial();
export type UpdateLabInput = z.infer<typeof updateLabSchema>;

export const saveRolesSchema = z.object({
  department: z.string().min(1).max(120),
  roles: z.array(z.object({ key: z.string().max(60).optional(), label: z.string().max(80), allows: z.string().max(20).optional() })).max(MAX_LAB_ROLES),
});
export type SaveRolesInput = z.infer<typeof saveRolesSchema>;
