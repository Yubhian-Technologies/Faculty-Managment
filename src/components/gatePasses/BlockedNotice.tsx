import Link from "next/link";
import type { GatePassBlockerCode, GatePassBlocker } from "@/lib/gatePasses/types";

// Illustrations from unDraw (https://undraw.co, free to use), served from its CDN.
const CDN = "https://cdn.undraw.co/illustrations";
const PICTURE: Record<GatePassBlockerCode, string> = {
  NO_CLASS_DAY: "a-moment-to-relax_mrkn", AFTER_HOURS: "back-home_3dun", ALREADY_REQUESTED: "accept-request_489a", NOT_LINKED: "under-construction_c2y1", NO_APPROVER: "under-construction_c2y1", NO_TIMING: "under-construction_c2y1",
};

/** Shown in place of the request form when a gate pass can't be raised: the reason, with a picture. */
export function BlockedNotice({ blocker }: { blocker: GatePassBlocker }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border bg-card p-6 text-center sm:p-10" role="status">
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static SVG */}
      <img src={`${CDN}/${PICTURE[blocker.code]}.svg`} alt="" className="h-44 w-auto max-w-full sm:h-56" />
      <h2 className="text-lg font-semibold">{blocker.title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{blocker.message}</p>
      {blocker.passId && (
        <Link href={`/student/gate-pass/${blocker.passId}`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">View Your Pass</Link>
      )}
    </div>
  );
}
