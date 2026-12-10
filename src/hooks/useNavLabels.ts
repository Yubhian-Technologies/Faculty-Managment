import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";

// Menu labels that follow a college setting: in a college that prepares question papers (Exam Cell > Mid
// Configuration), the Mid Question Bank entries read "Mid Question Papers". One cached request; until it answers
// (or for roles that can't read it) the menu keeps its usual labels.

// The roles that may read the setting (the route answers 401 to everyone else, which showed up as a red error in the
// browser console for students, the Theatre Admin and others): ask only when the person holds one of them.
const MID_SETTING_READERS = new Set(["EXAM_CELL", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "PANEL_MEMBER", "COLLEGE_STAFF"]);

const MID_HREFS = ["/panel/mid-bank", "/hod/question-banks", "/exam-cell/question-banks"];

export function useNavLabels(): (href: string, label: string) => string {
  const user = useAuthStore((s) => s.user);
  const canRead = [user?.role, user?.realRole, ...(user?.roles ?? [])].some((r) => !!r && MID_SETTING_READERS.has(r));
  const { data: papers } = useQuery({
    queryKey: ["mid-preparation", user?.collegeId],
    queryFn: () => fetch("/api/college/exam-mid-settings").then((r) => (r.ok ? r.json() : null))
      .then((d: { settings?: { midPreparation?: string } } | null) => d?.settings?.midPreparation === "PAPERS").catch(() => false),
    enabled: !!user?.collegeId && canRead,
    staleTime: 10 * 60_000,
  });
  return (href, label) => (papers && MID_HREFS.includes(href) ? label.replace("Mid Question Bank", "Mid Question Papers") : label);
}
