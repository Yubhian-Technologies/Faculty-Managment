import { fromCollegeAdminPath } from "@/lib/auth/collegeAdminPaths";

// The holidays screens are shared by Academics, College Office and Principal / Vice Principal;
// links inside them stay in whichever area the person opened them from.
export function holidaysBaseFor(pathname: string | null): string {
  // A College Admin reads the Principal's pages under /college-admin.
  const path = pathname && fromCollegeAdminPath(pathname);
  if (path?.startsWith("/college-office")) return "/college-office/holidays";
  if (path?.startsWith("/principal")) return "/principal/holiday-calendar";
  return "/academics/holidays";
}
