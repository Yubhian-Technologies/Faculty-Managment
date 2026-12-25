import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";

// Whether this college prepares Mid question PAPERS (Exam Cell > Mid Configuration > Faculty guidelines) instead of a
// question bank. Menu entries, page titles and dashboard panels read their wording from this one setting, so a college's
// names always follow its own configuration. One cached request; until it answers (or for roles that can't read it) the
// question bank wording is used.

// The roles that may read the setting (the route answers 401 to everyone else, which showed up as a red error in the
// browser console for students, the Theatre Admin and others): ask only when the person holds one of them.
const MID_SETTING_READERS = new Set(["EXAM_CELL", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "PANEL_MEMBER", "COLLEGE_STAFF"]);

export function useMidPapers(): boolean {
  const user = useAuthStore((s) => s.user);
  const canRead = [user?.role, user?.realRole, ...(user?.roles ?? [])].some((r) => !!r && MID_SETTING_READERS.has(r));
  const { data: papers } = useQuery({
    queryKey: ["mid-preparation", user?.collegeId],
    queryFn: () => fetch("/api/college/exam-mid-settings").then((r) => (r.ok ? r.json() : null))
      .then((d: { settings?: { midPreparation?: string } } | null) => d?.settings?.midPreparation === "PAPERS").catch(() => false),
    enabled: !!user?.collegeId && canRead,
    staleTime: 10 * 60_000,
  });
  return papers === true;
}
