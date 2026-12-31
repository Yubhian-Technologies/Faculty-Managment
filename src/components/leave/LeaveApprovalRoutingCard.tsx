"use client";

import { useEffect, useState } from "react";
import { History, Plus, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EditableFields, useEditGate } from "@/components/shared/EditableFields";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import {
  ROUTABLE_REQUESTER_ROLES, allowedStagesForRole, configuredStages, type LeaveApprovalRouting,
} from "@/lib/leave/approvalRouting";
import { AUTO_APPROVAL } from "@/lib/leave/postRouting";
import { ROLE_LABELS, type FacultyNorms, type UserRole } from "@/types/core";
import { LEAVE_APPROVER_STAGE_LABELS, type LeaveApproverStage } from "@/types/leave";
import { formatDateTime } from "@/lib/utils";

// A stage, or a post's title.
interface RoutingRoleChange {
  role: UserRole;
  from: string | string[];
  to: string | string[];
}

const stageNames = (v: string | string[]) =>
  (Array.isArray(v) ? v : [v]).map((s) => LEAVE_APPROVER_STAGE_LABELS[s as LeaveApproverStage] ?? s).join(" + ");

interface Routing {
  stages: Partial<Record<UserRole, LeaveApproverStage[]>>;
  /** Roles whose leave goes to a named post ("seat:<id>") or is approved on submission ("AUTO"). */
  posts: Partial<Record<UserRole, string>>;
}

interface Post { key: string; title: string; holderName: string }

// Posts the stages above them already name.
const STAGE_TITLES = ["principal", "vice principal"];

const postLabel = (key: string, posts: Post[]) => {
  if (key === AUTO_APPROVAL) return "Approved Automatically";
  const post = posts.find((p) => p.key === key);
  return post ? `${post.title} (${post.holderName || "Vacant"})` : "Removed Post";
};

interface RoutingChangeLogEntry {
  id: string;
  performedByName?: string;
  performedByRole?: string;
  timestamp?: unknown;
  details?: { changes?: RoutingRoleChange[] };
}

// Settings > "Leave Approval Routing" - who a leave request goes to first,
// per requester role: one approver, several of whom any one decides, or one named post (Vice Chancellor, Registrar ...:
// leave only, saved as a "by post" rule, lib/leave/postRouting.ts). Saved on its own (not with the page's main Save button)
// so it's obvious what a click here changes.
export function LeaveApprovalRoutingCard() {
  const [routing, setRouting] = useState<Routing>({ stages: {}, posts: {} });
  const [posts, setPosts] = useState<Post[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const gate = useEditGate(routing, setRouting);
  const [history, setHistory] = useState<RoutingChangeLogEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyOpen, setHistoryOpen] = useState(false);

  function loadHistory() {
    setHistoryLoading(true);
    // The shared college-wide audit log, filtered down to just this card's
    // own action - it also carries unrelated entries (ratios, teaching
    // hours, ...) from the same Settings page's main Save button, which
    // would otherwise bury "who changed the routing and when" in noise.
    fetch("/api/college/audit-logs")
      .then((r) => r.json() as Promise<{ logs?: (RoutingChangeLogEntry & { action?: string })[] }>)
      .then((d) => setHistory((d.logs ?? []).filter((l) => l.action === "LEAVE_ROUTING_UPDATED")))
      .catch(() => {}) // non-critical - the routing itself still loaded/saved fine
      .finally(() => setHistoryLoading(false));
  }

  useEffect(() => {
    fetch("/api/college/settings/general?postOptions=1")
      .then((r) => (r.ok ? (r.json() as Promise<{ settings: FacultyNorms; postOptions?: { posts: Post[] } }>) : Promise.reject(new Error())))
      .then(({ settings, postOptions }) => {
        const saved = settings.leaveApprovalRouting ?? {};
        const next: Routing = { stages: {}, posts: {} };
        for (const role of ROUTABLE_REQUESTER_ROLES) {
          next.stages[role] = configuredStages(saved, role);
          const post = settings.leavePostRouting?.[`role:${role}`];
          if (post) next.posts[role] = post;
        }
        setRouting(next);
        setPosts(postOptions?.posts ?? []);
        setLoaded(true);
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load leave routing" }))
      .finally(() => setIsLoading(false));
    loadHistory();
  }, []);

  async function handleSave() {
    setIsSaving(true);
    try {
      const res = await fetch("/api/college/settings/general", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leaveApprovalRouting: routing.stages,
          leavePostRouting: Object.fromEntries(Object.entries(routing.posts).map(([role, key]) => [`role:${role}`, key])),
          leavePostScope: "roles",
        }),
      });
      if (!res.ok) {
        const j = await res.json() as { error?: string };
        throw new Error(j.error ?? "Unable to save");
      }
      gate.done();
      const { moved } = await res.json() as { moved?: { leaves: number; permissions: number; failed: number } };
      const count = (moved?.leaves ?? 0) + (moved?.permissions ?? 0);
      toast({
        variant: moved?.failed ? "destructive" : "success",
        title: "Leave approval routing saved.",
        description: moved?.failed
          ? "Unable to move some waiting requests. Open the approval queue to check them."
          : count > 0 ? `${count} waiting request${count === 1 ? "" : "s"} moved to the new approvers.` : undefined,
      });
      // Refreshed right away, not just on next page load, so whoever's
      // looking at this card sees their own change (and anyone else's) land
      // in the history immediately.
      loadHistory();
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to save" });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle className="text-base">Leave Approval Routing</CardTitle>
          <CardDescription>Choose who receives each role&apos;s leave and permission requests. Add more than one approver with +; any one of them can decide. Saving also moves the requests still waiting. &quot;Head of Department&quot; applies only to someone who belongs to a department; otherwise the request goes to the Principal. &quot;Principal&quot; and &quot;Vice Principal&quot; route to that person. A post such as Vice Chancellor or Registrar takes leave only (permissions keep the routing they had), and only its holder can decide it. The Principal can act on a request routed to the Vice Principal, but not the other way round.</CardDescription>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          title="View routing change history"
          aria-label="View routing change history"
          onClick={() => setHistoryOpen(true)}
        >
          <History className="h-4 w-4" />
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-40 bg-muted animate-pulse rounded-lg" />
        ) : (
          <EditableFields gate={gate} onSave={() => void handleSave()} saving={isSaving} canEdit={loaded} className="space-y-3">
            <div className="divide-y rounded-lg border">
              {ROUTABLE_REQUESTER_ROLES.map((role) => {
                const allowed = allowedStagesForRole(role);
                const post = routing.posts[role];
                const stages = routing.stages[role] ?? configuredStages(undefined, role);
                const picked: string[] = post ? [post] : stages;
                const unused = allowed.filter((s) => !stages.includes(s));
                const postKeys = posts.filter((p) => !STAGE_TITLES.includes(p.title.trim().toLowerCase())).map((p) => p.key);
                const postChoices = [...new Set([...(post ? [post] : []), ...postKeys, AUTO_APPROVAL])];
                const label = (value: string) => LEAVE_APPROVER_STAGE_LABELS[value as LeaveApproverStage] ?? postLabel(value, posts);
                const set = (next: LeaveApproverStage[]) =>
                  setRouting((prev) => ({ ...prev, stages: { ...prev.stages, [role]: next } }));
                // A post replaces every approver of the row; a stage replaces the post.
                const choose = (from: string, to: string) => setRouting((prev) => {
                  const nextPosts = { ...prev.posts };
                  if (to === AUTO_APPROVAL || to.startsWith("seat:")) {
                    nextPosts[role] = to;
                    return { ...prev, posts: nextPosts };
                  }
                  delete nextPosts[role];
                  const next = from === post ? [to as LeaveApproverStage] : stages.map((s) => (s === from ? to as LeaveApproverStage : s));
                  return { stages: { ...prev.stages, [role]: next }, posts: nextPosts };
                });
                return (
                  <div key={role} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                    <span className="text-sm font-medium">{ROLE_LABELS[role as UserRole]}</span>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className="text-xs text-muted-foreground">goes to</span>
                      {picked.map((value, i) => (
                        <div key={value} className="flex items-center gap-1">
                          {i > 0 && <span className="text-xs text-muted-foreground">or</span>}
                          <Select value={value} onValueChange={(v) => choose(value, v)}>
                            <SelectTrigger className={post ? "w-72" : "w-56"}><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {allowed.filter((s) => s === value || !picked.includes(s)).map((s) => (
                                <SelectItem key={s} value={s}>{LEAVE_APPROVER_STAGE_LABELS[s]}</SelectItem>
                              ))}
                              {postChoices.map((key) => <SelectItem key={key} value={key}>{postLabel(key, posts)}</SelectItem>)}
                            </SelectContent>
                          </Select>
                          {picked.length > 1 && (
                            <Button data-edit-only variant="ghost" size="icon" title="Remove approver"
                              aria-label={`Remove ${label(value)} for ${ROLE_LABELS[role as UserRole]}`}
                              onClick={() => set(stages.filter((s) => s !== value))}>
                              <X className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      ))}
                      {!post && unused.length > 0 && allowed.length > 1 && (
                        <Button data-edit-only variant="outline" size="icon" title="Add approver"
                          aria-label={`Add approver for ${ROLE_LABELS[role as UserRole]}`}
                          onClick={() => set([...stages, unused[0]])}>
                          <Plus className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                    {post && (
                      <p className="w-full text-right text-xs text-muted-foreground">Permissions go to {stageNames(stages)}.</p>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">The Principal&apos;s own leave goes to Management unless a post is chosen for it.</p>
          </EditableFields>
        )}
      </CardContent>

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Routing Change History</DialogTitle>
            <DialogDescription>Changes to the Leave Approval Routing, with who made them and when.</DialogDescription>
          </DialogHeader>
          {historyLoading ? (
            <div className="h-16 bg-muted animate-pulse rounded-lg" />
          ) : history.length === 0 ? (
            <p className="text-sm text-muted-foreground">No changes yet.</p>
          ) : (
            <div className="divide-y rounded-lg border max-h-96 overflow-y-auto">
              {history.map((entry) => (
                <div key={entry.id} className="px-3 py-2 text-sm space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-medium">
                        {entry.performedByRole ? (ROLE_LABELS[entry.performedByRole as UserRole] ?? entry.performedByRole) : "Someone"}
                      </span>
                      {entry.performedByName ? ` (${entry.performedByName})` : ""} changed the routing
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(entry.timestamp as Parameters<typeof formatDateTime>[0])}
                    </span>
                  </div>
                  {/* Older entries saved before this per-role diff existed have
                      no `changes` array - the summary line above is all they
                      can show. */}
                  {entry.details?.changes && entry.details.changes.length > 0 && (
                    <div className="space-y-0.5 pl-3 border-l-2">
                      {entry.details.changes.map((c) => (
                        <p key={c.role} className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">{ROLE_LABELS[c.role] ?? c.role}</span>
                          {": "}
                          {stageNames(c.from)}
                          {" → "}
                          <span className="text-foreground">{stageNames(c.to)}</span>
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
