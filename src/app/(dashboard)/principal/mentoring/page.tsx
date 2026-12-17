import { redirect } from "next/navigation";

// Mentoring is now Counselling: old links, bookmarks and notifications land on the new page.
export default function Page() {
  redirect("/principal/counselling");
}
