"use client";

import { useAuthStore } from "@/store/authStore";
import { isCollegeViewOnly } from "@/lib/auth/officeView";

/** True for a College Office login viewing the Principal's pages: hide every edit / approve control. */
export function useCollegeViewOnly(): boolean {
  return useAuthStore((s) => isCollegeViewOnly(s.user));
}
