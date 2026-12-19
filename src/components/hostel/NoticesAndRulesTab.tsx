"use client";

import { useMemo, useState } from "react";
import { BookOpen, ChevronDown, Megaphone, Pin, Plus, Trash2, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/shared/PageHeader";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/theatre/client";
import type { BlockSummary } from "@/lib/hostel/server";
import type { HostelNotice, HostelRule } from "@/types/hostel";

const fail = (e: unknown) => toast({ title: e instanceof Error ? e.message : "Unable to complete the request.", variant: "destructive" });

const RULE_CATEGORIES = ["General", "Timings & Outing", "Discipline", "Room & Mess", "Visitors", "Safety"];

function fmtDateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function NoticesAndRulesTab({ mode }: { mode: "dcw" | "warden" }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [subTab, setSubTab] = useState<"notices" | "rules">("notices");
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [editNotice, setEditNotice] = useState<HostelNotice | undefined>(undefined);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [editRule, setEditRule] = useState<HostelRule | undefined>(undefined);

  const overview = useQuery({
    queryKey: ["hostel", "overview"],
    queryFn: () => api<{ blocks: BlockSummary[] }>("/api/hostel/overview"),
  });
  const noticesQ = useQuery({
    queryKey: ["hostel", "notices"],
    refetchOnMount: "always",
    queryFn: () => api<{ notices: HostelNotice[] }>("/api/hostel/notices"),
  });
  const rulesQ = useQuery({
    queryKey: ["hostel", "rules"],
    refetchOnMount: "always",
    queryFn: () => api<{ rules: HostelRule[] }>("/api/hostel/rules"),
  });

  const blocks = useMemo(() => overview.data?.blocks ?? [], [overview.data]);
  const notices = useMemo(() => noticesQ.data?.notices ?? [], [noticesQ.data]);
  const rules = useMemo(() => rulesQ.data?.rules ?? [], [rulesQ.data]);

  const reloadAll = () => {
    void qc.invalidateQueries({ queryKey: ["hostel", "notices"] });
    void qc.invalidateQueries({ queryKey: ["hostel", "rules"] });
  };

  async function deleteNotice(id: string) {
    try {
      await api(`/api/hostel/notices/${id}`, "DELETE");
      toast({ title: "Notice deleted." });
      reloadAll();
    } catch (e) {
      fail(e);
    }
  }

  async function deleteRule(id: string) {
    try {
      await api(`/api/hostel/rules/${id}`, "DELETE");
      toast({ title: "Rule removed." });
      reloadAll();
    } catch (e) {
      fail(e);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hostel Notices & Rules"
        description="Share notices/updates with students and maintain hostel rules & guidelines."
        actions={
          subTab === "notices" ? (
            <Button size="sm" onClick={() => { setEditNotice(undefined); setNoticeOpen(true); }} disabled={!blocks.length}>
              <Plus className="h-4 w-4 mr-1.5" />
              Post Notice
            </Button>
          ) : (
            <Button size="sm" onClick={() => { setEditRule(undefined); setRuleOpen(true); }} disabled={mode === "warden" && !blocks.length}>
              <Plus className="h-4 w-4 mr-1.5" />
              Add Rule / Guideline
            </Button>
          )
        }
      />

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={subTab === "notices" ? "default" : "outline"} onClick={() => setSubTab("notices")}>
          <Megaphone className="h-4 w-4 mr-1.5" />
          Notices &amp; Updates ({notices.length})
        </Button>
        <Button size="sm" variant={subTab === "rules" ? "default" : "outline"} onClick={() => setSubTab("rules")}>
          <BookOpen className="h-4 w-4 mr-1.5" />
          Rules &amp; Guidelines ({rules.length})
        </Button>
      </div>

      {subTab === "notices" && (
        <div className="space-y-3">
          {notices.map((n) => {
            const canEditNotice = mode === "dcw" || user?.uid === n.postedByUid;
            return (
              <div key={n.id} className="rounded-xl border bg-card p-4 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {n.pinned && (
                        <Badge variant="default" className="gap-1">
                          <Pin className="h-3 w-3" /> Pinned
                        </Badge>
                      )}
                      {n.blockNames.length === 0 ? (
                        <Badge variant="outline">All Hostel Blocks</Badge>
                      ) : (
                        n.blockNames.map((b) => <Badge key={b} variant="outline">{b}</Badge>)
                      )}
                    </div>
                    <p className="font-semibold text-base">{n.title}</p>
                  </div>
                  {canEditNotice && (
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => { setEditNotice(n); setNoticeOpen(true); }}>Edit</Button>
                      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => deleteNotice(n.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
                <p className="text-sm whitespace-pre-wrap">{n.message}</p>
                <p className="text-[11px] text-muted-foreground">
                  Posted by {n.postedByName} ({n.postedByRole === "DEPUTY_CHIEF_WARDEN" ? "Dy. Chief Warden" : "Warden"}) · {fmtDateTime(n.createdAtMs)}
                </p>
              </div>
            );
          })}
          {!notices.length && !noticesQ.isLoading && (
            <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              No hostel notices shared yet. Click <strong>Post Notice</strong> to notify students.
            </div>
          )}
        </div>
      )}

      {subTab === "rules" && (
        <div className="space-y-3">
          {rules.map((r) => {
            const canEditRule = mode === "dcw" || (r.blockId !== "" && blocks.some((b) => b.id === r.blockId));
            return (
              <div key={r.id} className="rounded-xl border bg-card p-4 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">#{r.order}</Badge>
                      {r.category && <Badge variant="outline">{r.category}</Badge>}
                      <Badge variant="outline">{r.blockName || "All Hostel Blocks"}</Badge>
                      {!r.active && <Badge variant="destructive">Hidden</Badge>}
                    </div>
                    <p className="font-semibold text-base">{r.title}</p>
                  </div>
                  {canEditRule && (
                    <div className="flex items-center gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => { setEditRule(r); setRuleOpen(true); }}>Edit</Button>
                      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => deleteRule(r.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
                <p className="text-sm whitespace-pre-wrap">{r.description}</p>
                <p className="text-[11px] text-muted-foreground">
                  Updated by {r.updatedByName} ({r.updatedByRole === "DEPUTY_CHIEF_WARDEN" ? "Dy. Chief Warden" : "Warden"}) · {fmtDateTime(r.updatedAtMs)}
                </p>
              </div>
            );
          })}
          {!rules.length && !rulesQ.isLoading && (
            <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
              No hostel rules &amp; guidelines added yet. Click <strong>Add Rule / Guideline</strong> to publish rules to students.
            </div>
          )}
        </div>
      )}

      {noticeOpen && (
        <NoticeFormDialog
          mode={mode}
          blocks={blocks}
          edit={editNotice}
          onClose={() => { setNoticeOpen(false); setEditNotice(undefined); }}
          onSaved={() => { setNoticeOpen(false); setEditNotice(undefined); reloadAll(); }}
        />
      )}

      {ruleOpen && (
        <RuleFormDialog
          mode={mode}
          blocks={blocks}
          edit={editRule}
          onClose={() => { setRuleOpen(false); setEditRule(undefined); }}
          onSaved={() => { setRuleOpen(false); setEditRule(undefined); reloadAll(); }}
        />
      )}
    </div>
  );
}

function NoticeFormDialog({
  mode, blocks, edit, onClose, onSaved,
}: {
  mode: "dcw" | "warden";
  blocks: BlockSummary[];
  edit?: HostelNotice;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(edit?.title ?? "");
  const [message, setMessage] = useState(edit?.message ?? "");
  const [blockIds, setBlockIds] = useState<string[]>(() => {
    if (edit?.blockIds?.length) return edit.blockIds;
    if (mode === "dcw") return blocks.map((b) => b.id);
    return blocks[0] ? [blocks[0].id] : [];
  });
  const [pinned, setPinned] = useState(edit?.pinned ?? false);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [genderFilter, setGenderFilter] = useState<"ALL" | "BOYS" | "GIRLS">("ALL");
  const [busy, setBusy] = useState(false);

  const visibleBlocks = useMemo(
    () => blocks.filter((b) => genderFilter === "ALL" || b.gender === genderFilter),
    [blocks, genderFilter],
  );

  const isAllBlocksSelected = mode === "dcw" && blocks.length > 0 && blocks.every((b) => blockIds.includes(b.id));

  const toggleBlock = (id: string, checked: boolean) => {
    setBlockIds((prev) => (checked ? Array.from(new Set([...prev, id])) : prev.filter((b) => b !== id)));
  };

  const triggerLabel = isAllBlocksSelected
    ? "All Hostel Blocks"
    : blockIds.length === 0
      ? "Select hostel blocks..."
      : blockIds.length === 1
        ? (() => {
            const b = blocks.find((x) => x.id === blockIds[0]);
            return b ? `${b.name} (${b.gender === "BOYS" ? "Boys" : "Girls"})` : "1 block selected";
          })()
        : `${blockIds.length} hostel blocks selected`;

  async function submit() {
    setBusy(true);
    try {
      const payload = {
        title,
        message,
        blockIds: isAllBlocksSelected ? [] : blockIds,
        pinned,
      };
      if (edit) await api(`/api/hostel/notices/${edit.id}`, "PATCH", payload);
      else await api("/api/hostel/notices", "POST", payload);
      toast({ title: edit ? "Notice updated." : "Notice shared and students notified." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg overflow-visible">
        <DialogHeader>
          <DialogTitle>{edit ? "Update Hostel Notice" : "Post Hostel Notice / Update"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <Label className="text-xs">Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Water Supply Maintenance Notice" />
          </div>

          <div className="space-y-2">
            <Label className="text-xs">Target Hostel Blocks *</Label>
            <Popover open={blocksOpen} onOpenChange={setBlocksOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={blocksOpen}
                  className="w-full justify-between font-normal bg-background"
                >
                  <span className="truncate">{triggerLabel}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                portal={false}
                align="start"
                className="w-[var(--radix-popover-trigger-width)] p-2 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                  <div className="flex items-center gap-1">
                    {(["ALL", "BOYS", "GIRLS"] as const).map((g) => (
                      <Button
                        key={g}
                        type="button"
                        size="sm"
                        variant={genderFilter === g ? "default" : "outline"}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setGenderFilter(g)}
                      >
                        {g === "ALL" ? "All" : g === "BOYS" ? "Boys" : "Girls"}
                      </Button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setBlockIds((prev) => Array.from(new Set([...prev, ...visibleBlocks.map((b) => b.id)])));
                      }}
                      className="font-medium text-primary hover:underline"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBlockIds([]);
                      }}
                      className="text-muted-foreground hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
                  {visibleBlocks.map((b) => {
                    const checked = blockIds.includes(b.id);
                    return (
                      <label key={b.id} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent cursor-pointer">
                        <div className="flex items-center gap-2.5">
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(c) => toggleBlock(b.id, Boolean(c))}
                          />
                          <span>{b.name}</span>
                        </div>
                        <Badge variant="outline" className="text-[11px]">
                          {b.gender === "BOYS" ? "Boys" : "Girls"}
                        </Badge>
                      </label>
                    );
                  })}
                  {visibleBlocks.length === 0 && (
                    <p className="p-2 text-xs text-muted-foreground">No hostel blocks match that filter.</p>
                  )}
                </div>
              </PopoverContent>
            </Popover>

            {!isAllBlocksSelected && blockIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {blockIds.map((id) => {
                  const b = blocks.find((x) => x.id === id);
                  if (!b) return null;
                  return (
                    <Badge key={id} variant="secondary" className="gap-1 pr-1">
                      <span>{b.name} ({b.gender === "BOYS" ? "Boys" : "Girls"})</span>
                      <button
                        type="button"
                        onClick={() => toggleBlock(id, false)}
                        className="rounded-full p-0.5 hover:bg-background"
                        aria-label={`Remove ${b.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Message / Information *</Label>
            <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Write the announcement or update for students." />
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <Checkbox checked={pinned} onCheckedChange={(c) => setPinned(Boolean(c))} />
            <span>Pin to top of student notices</span>
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Saving..." : edit ? "Save Changes" : "Post & Notify Students"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RuleFormDialog({
  mode, blocks, edit, onClose, onSaved,
}: {
  mode: "dcw" | "warden";
  blocks: BlockSummary[];
  edit?: HostelRule;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(edit?.title ?? "");
  const [category, setCategory] = useState(edit?.category ?? RULE_CATEGORIES[0]);
  const [blockId, setBlockId] = useState(edit?.blockId ?? (mode === "warden" ? (blocks[0]?.id ?? "") : ""));
  const [order, setOrder] = useState(String(edit?.order ?? 1));
  const [description, setDescription] = useState(edit?.description ?? "");
  const [active, setActive] = useState(edit?.active ?? true);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const payload = {
        title,
        category,
        blockId,
        order: Number(order || 1),
        description,
        active,
      };
      if (edit) await api(`/api/hostel/rules/${edit.id}`, "PATCH", payload);
      else await api("/api/hostel/rules", "POST", payload);
      toast({ title: edit ? "Rule updated." : "Rule published to students." });
      onSaved();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] rounded-2xl sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{edit ? "Update Rule / Guideline" : "Add Rule / Guideline"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <Label className="text-xs">Title *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Hostel Entry & Study Hours" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Category</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RULE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Applies To *</Label>
              <Select value={blockId || "__ALL__"} onValueChange={(v) => setBlockId(v === "__ALL__" ? "" : v)}>
                <SelectTrigger className="bg-background"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {mode === "dcw" && <SelectItem value="__ALL__">All Hostel Blocks</SelectItem>}
                  {blocks.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Display Order</Label>
              <Input type="number" min={1} max={999} value={order} onChange={(e) => setOrder(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Rule / Guideline Details *</Label>
            <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Write the hostel rule or guideline clearly." />
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <Checkbox checked={active} onCheckedChange={(c) => setActive(Boolean(c))} />
            <span>Visible to students on Rules &amp; Guidelines board</span>
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Saving..." : "Save Rule"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
