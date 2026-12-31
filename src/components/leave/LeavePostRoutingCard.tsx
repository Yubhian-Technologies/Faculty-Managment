"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { NOT_POST_ROLES } from "@/lib/leave/postRouting";
import { ROUTABLE_REQUESTER_ROLES } from "@/lib/leave/approvalRouting";
import { ROLE_LABELS, type FacultyNorms } from "@/types/core";

interface Rule { requester: string; approver: string }
interface Options { posts: { key: string; title: string; holderName: string }[]; units: string[] }

// Settings > "Leave Approval by Post": whose leave one named post decides, or is approved on submission. Leave only;
// anyone with no rule here follows Leave Approval Routing above.
export function LeavePostRoutingCard() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [options, setOptions] = useState<Options>({ posts: [], units: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const gate = useEditGate(rules, setRules);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/college/settings/general?postOptions=1");
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as { settings: FacultyNorms; postOptions?: Options };
        setOptions(json.postOptions ?? { posts: [], units: [] });
        setRules(Object.entries(json.settings.leavePostRouting ?? {}).map(([requester, approver]) => ({ requester, approver })));
        setLoaded(true);
      } catch {
        toast({ variant: "destructive", title: "Unable to load leave approval by post." });
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const postLabel = (p: Options["posts"][number]) => `${p.title} (${p.holderName || "Vacant"})`;
  const requesters = [
    ...options.posts.map((p) => ({ key: p.key, label: postLabel(p) })),
    ...ROUTABLE_REQUESTER_ROLES.filter((r) => !NOT_POST_ROLES.includes(r)).map((r) => ({ key: `role:${r}`, label: ROLE_LABELS[r] })),
    ...options.units.map((u) => ({ key: `unit:${u}`, label: `Head of ${u}` })),
    { key: "unitHead", label: "Office Unit Head (any other unit)" },
  ];
  const approvers = [{ key: "AUTO", label: "Approved Automatically" }, ...options.posts.map((p) => ({ key: p.key, label: postLabel(p) }))];

  const change = (index: number, patch: Partial<Rule>) => setRules((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  async function handleSave() {
    if (rules.some((r) => !r.requester || !r.approver)) {
      toast({ variant: "destructive", title: "Select whose leave and who approves it on every row." });
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/college/settings/general", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leavePostRouting: Object.fromEntries(rules.map((r) => [r.requester, r.approver])) }),
      });
      const json = (await res.json()) as { error?: string; moved?: { leaves: number; failed: number } };
      if (!res.ok) throw new Error(json.error ?? "Unable to save leave approval by post.");
      gate.done();
      const moved = json.moved?.leaves ?? 0;
      toast({
        variant: json.moved?.failed ? "destructive" : "success",
        title: "Leave approval by post saved.",
        description: json.moved?.failed
          ? "Unable to move some waiting requests. Open the approval queue to check them."
          : moved > 0 ? `${moved} waiting request${moved === 1 ? "" : "s"} moved to the new approvers.` : undefined,
      });
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to save leave approval by post." });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Leave Approval by Post</CardTitle>
        <CardDescription>
          Send a post&apos;s leave to one named post, or approve it automatically. Only the holder of the chosen post can decide it.
          A rule here replaces the routing above; if several apply to a person, their most senior post decides. Short permissions are not affected.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
        ) : (
          <EditableFields gate={gate} onSave={() => void handleSave()} saving={isSaving} canEdit={loaded} className="space-y-3">
            {rules.length === 0 ? (
              <p className="text-sm text-muted-foreground">No rules yet. Everyone follows Leave Approval Routing.</p>
            ) : (
              <div className="divide-y rounded-lg border">
                {rules.map((rule, index) => (
                  <div key={index} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <Select value={rule.requester} onValueChange={(v) => change(index, { requester: v })}>
                      <SelectTrigger className="w-full sm:w-72" aria-label="Whose leave"><SelectValue placeholder="Select whose leave" /></SelectTrigger>
                      <SelectContent>
                        {requesters.filter((o) => o.key === rule.requester || !rules.some((r) => r.requester === o.key)).map((o) => (
                          <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="text-xs text-muted-foreground">goes to</span>
                    <Select value={rule.approver} onValueChange={(v) => change(index, { approver: v })}>
                      <SelectTrigger className="w-full sm:w-72" aria-label="Approver"><SelectValue placeholder="Select approver" /></SelectTrigger>
                      <SelectContent>
                        {approvers.filter((o) => o.key !== rule.requester).map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button data-edit-only variant="ghost" size="icon" title="Remove Rule" aria-label="Remove rule"
                      onClick={() => setRules((prev) => prev.filter((_, i) => i !== index))}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            <Button data-edit-only variant="outline" size="sm" onClick={() => setRules((prev) => [...prev, { requester: "", approver: "" }])}>
              <Plus className="mr-1 h-4 w-4" /> Add Rule
            </Button>
          </EditableFields>
        )}
      </CardContent>
    </Card>
  );
}
