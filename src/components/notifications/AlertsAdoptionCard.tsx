"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing, Copy } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import type { AdoptionSummary } from "@/lib/push/adoption";

// "Alerts On" (HOD and Principal / VP dashboards): how many of their faculty get alerts on a phone or computer, how
// many through the Home Screen app, and who has not set it up - with a message to send them. Data:
// GET /api/college/push/adoption (kept 10 minutes on the server). Hidden while nobody in scope has a login.

const SHARE_MESSAGE =
  "Set up Vishnu People on your phone: open www.vishnupeople.in and sign in, tap Add (on iPhone: Share > Add to " +
  "Home Screen, then open it from the new icon), then tap Turn On and choose Allow. You will get leave, permission, " +
  "substitute and class alerts even when the app is closed.";

export function AlertsAdoptionCard() {
  const [showList, setShowList] = useState(false);
  const { data } = useQuery({
    queryKey: ["push-adoption"],
    queryFn: async () => {
      const res = await fetch("/api/college/push/adoption");
      if (!res.ok) throw new Error("Unable to load the alerts count.");
      return (await res.json()) as AdoptionSummary;
    },
    staleTime: 10 * 60_000,
    retry: false,
  });
  if (!data || data.total === 0) return null;

  const pct = Math.round((data.on / data.total) * 100);
  const copy = () => {
    void navigator.clipboard?.writeText(SHARE_MESSAGE).then(
      () => toast({ variant: "success", title: "Message copied." }),
      () => toast({ variant: "destructive", title: "Unable to copy the message. Select it and copy it instead." }),
    );
  };

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div>
            <p className="text-sm font-medium">Alerts On</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {data.on} <span className="text-sm font-normal text-muted-foreground">of {data.total} faculty</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {data.app} on the Home Screen app{data.noLogin > 0 ? ` · ${data.noLogin} with no login yet` : ""}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={copy}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy Setup Message</Button>
          {data.notOn.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setShowList((s) => !s)}>
              {showList ? "Hide List" : `Not Set Up (${data.notOn.length})`}
            </Button>
          )}
        </div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Faculty with alerts on">
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      {showList && (
        <ul className="mt-3 max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
          {data.notOn.map((p) => (
            <li key={p.facultyId} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="truncate">{p.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{p.department}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
