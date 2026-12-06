import { redirect } from "next/navigation";

// The action items are a tab of the one Meetings screen now; old links and notifications still land here.
export default function Page() {
  redirect("/panel/meetings?tab=actions");
}
