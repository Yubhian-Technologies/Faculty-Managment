"use client";

import { useQuery } from "@tanstack/react-query";
import { vpApi } from "./client";

export interface VisitorContext {
  applicantRole: string | null; approvalStage: string | null; approvalLabel: string | null;
  gates: string[]; maxDays: number; isDesk: boolean; isLeadership: boolean; uid: string; collegeName: string;
  /** The gate desk: every college of its location (it picks one for a walk-in). */
  colleges: { id: string; name: string }[];
}
/** Who the viewer is for visitor passes (may they apply, who approves, the gates, the college name). */
export function useVisitorContext() {
  return useQuery({ queryKey: ["visitor-context"], queryFn: () => vpApi<VisitorContext>("/api/college/visitor-passes?view=context"), staleTime: 60_000 });
}
