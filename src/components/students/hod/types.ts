import type { StudentListItem, Section } from "@/types";

export type StudentRow = Record<string, unknown> & StudentListItem;
export type SectionRow = Section & { id: string; accessLevel?: "primary" | "secondary" };

export type BulkMode = "move" | "unassign";
// Response of POST /api/college/students/bulk-move (a dry run returns the plan
// without writing anything).
export interface BulkPlan {
  moves: { id: string; name: string; rollNumber: string; from: string; to: string }[];
  skipped: { id: string; name: string; reason: string }[];
}
