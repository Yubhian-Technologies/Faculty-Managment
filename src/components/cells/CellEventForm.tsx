"use client";

import { useState } from "react";
import { CalendarDays, FileText, GraduationCap, HelpCircle, Image as ImageIcon, Mail, MapPin, Mic, Music, Plus, Save, ShieldCheck, Sparkles, Star, Tag, Trash2, UserCog, Users, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { toast } from "@/hooks/useToast";
import { CELL_EVENT_MODES, CELL_EVENT_TYPES, OFFICIAL_ROLES, type CellEventAudience } from "@/lib/cells/types";
import type { CellView } from "@/lib/cells/service";
import { SongPicker } from "@/components/songs/SongPicker";
import { raiseEvent } from "./api";

// One dynamic form for an event of a forum, in tabs: Details, Schedule, Media, Content, Eligibility, Officials, Songs, FAQs, Rules.
// A coordinator's event is for their own department; the Faculty Head's is for the whole college. Nothing here names who
// approves: that is read from the forum on the server.

type Official = { role: string; name: string; email: string; bio: string; expertise: string; profileUrl: string; linkedinUrl: string };
type Draft = {
  title: string; eventType: string; mode: string; description: string;
  startDate: string; startTime: string; endDate: string; endTime: string; venue: string;
  bannerUrl: string; logoUrl: string;
  tags: string[]; highlights: string[]; outcomes: string;
  years: number[]; departments: string[]; capacity: string;
  organiser: string; coOrganiser: string; facilitator: string; officials: Official[];
  faqs: { question: string; answer: string }[]; rules: string[]; songIds: string[];
};

const blank = (): Draft => ({
  title: "", eventType: "WORKSHOP", mode: "OFFLINE", description: "", startDate: "", startTime: "09:00", endDate: "", endTime: "17:00", venue: "",
  bannerUrl: "", logoUrl: "", tags: [], highlights: [], outcomes: "", years: [], departments: [], capacity: "",
  organiser: "", coOrganiser: "", facilitator: "", officials: [], faqs: [], rules: [], songIds: [],
});
const blankOfficial = (): Official => ({ role: "Speaker", name: "", email: "", bio: "", expertise: "", profileUrl: "", linkedinUrl: "" });

const TABS: { key: string; label: string; icon: LucideIcon }[] = [
  { key: "details", label: "Details", icon: Star }, { key: "schedule", label: "Schedule", icon: CalendarDays }, { key: "media", label: "Media", icon: ImageIcon },
  { key: "content", label: "Content", icon: Tag }, { key: "eligibility", label: "Eligibility", icon: GraduationCap }, { key: "officials", label: "Officials", icon: Mic },
  { key: "songs", label: "Songs", icon: Music }, { key: "faqs", label: "FAQs", icon: HelpCircle }, { key: "rules", label: "Rules", icon: ShieldCheck },
];
const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const control = "h-11 rounded-lg border bg-background px-3 text-sm shadow-none";
const selectClass = `${control} w-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50`;

/** A titled block of the form: an icon, the title, and a thin rule under it. */
function Section({ icon: Icon, title, hint, children }: { icon: LucideIcon; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
      <div className="space-y-1.5"><h3 className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4" />{title}</h3><div className="border-b" />{hint && <p className="pt-1 text-sm text-muted-foreground">{hint}</p>}</div>
      {children}
    </section>
  );
}
function Field({ label, required, children, className }: { label: string; required?: boolean; children: React.ReactNode; className?: string }) {
  return <div className={`min-w-0 space-y-1.5 ${className ?? ""}`}><label className="block text-xs font-medium text-foreground/80">{label}{required && <span className="text-destructive"> *</span>}</label>{children}</div>;
}

/** A list of short lines (tags, highlights, rules) that grows one box at a time. */
function Lines({ values, onChange, placeholder, max, addLabel }: { values: string[]; onChange: (v: string[]) => void; placeholder: string; max: number; addLabel: string }) {
  return (
    <div className="space-y-2">
      {values.map((v, i) => (
        <div key={i} className="flex gap-2">
          <Input className={control} value={v} maxLength={300} placeholder={placeholder} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} />
          <Button type="button" variant="ghost" size="icon" className="h-11 w-11 text-muted-foreground" aria-label="Remove" onClick={() => onChange(values.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      {values.length < max && <Button type="button" variant="outline" className="h-10 w-full border-dashed text-muted-foreground" onClick={() => onChange([...values, ""])}><Plus className="mr-1.5 h-4 w-4" />{addLabel}</Button>}
    </div>
  );
}

export function CellEventForm({ cell, audience, open, onOpenChange, onCreated, departments }: {
  cell: CellView; audience: CellEventAudience; open: boolean; onOpenChange: (o: boolean) => void; onCreated: () => void; departments: string[];
}) {
  const [tab, setTab] = useState("details");
  const [d, setD] = useState<Draft>(blank);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setOfficial = (i: number, p: Partial<Official>) => set("officials", d.officials.map((x, j) => (j === i ? { ...x, ...p } : x)));

  // What is still missing, per tab: a red dot on the tab after the first try to send.
  const missing: Record<string, boolean> = {
    details: !d.title.trim() || !d.description.trim() || !d.organiser.trim(),
    schedule: !d.startDate || !d.endDate || !d.venue.trim(),
    media: false, content: !d.outcomes.trim(), eligibility: d.years.length === 0, faqs: false, rules: false, songs: false,
    officials: d.officials.some((o) => !o.name.trim() || !o.email.trim()),
  };

  async function submit() {
    if (TABS.some((t) => missing[t.key])) {
      setTried(true);
      const first = TABS.find((t) => missing[t.key])!;
      setTab(first.key);
      toast({ variant: "destructive", title: `Complete the required fields in ${TABS.filter((t) => missing[t.key]).map((t) => t.label).join(", ")}.` });
      return;
    }
    const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
    const body = {
      audience, title: d.title, eventType: d.eventType, mode: d.mode, description: d.description,
      startAt: d.startDate && d.startTime ? `${d.startDate}T${d.startTime}` : "", endAt: d.endDate && d.endTime ? `${d.endDate}T${d.endTime}` : "", venue: d.venue,
      bannerUrl: d.bannerUrl || undefined, logoUrl: d.logoUrl || undefined,
      tags: clean(d.tags), highlights: clean(d.highlights), outcomes: d.outcomes,
      years: d.years, departments: d.departments, capacity: d.capacity ? Number(d.capacity) : undefined,
      organiser: d.organiser, coOrganiser: d.coOrganiser || undefined, facilitator: d.facilitator || undefined,
      resourcePersons: d.officials.map((o) => ({ role: o.role, name: o.name, email: o.email, bio: o.bio || undefined, expertise: o.expertise || undefined, profileUrl: o.profileUrl || undefined, linkedinUrl: o.linkedinUrl || undefined })),
      faqs: d.faqs.filter((f) => f.question.trim() && f.answer.trim()), rules: clean(d.rules), songIds: d.songIds,
    };
    setSaving(true);
    try {
      await raiseEvent(cell.id, body);
      toast({ variant: "success", title: audience === "COLLEGE" ? "Event sent to the Principal." : "Event sent to the Faculty Head." });
      setD(blank()); setTab("details"); setTried(false);
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to send the event." });
    } finally {
      setSaving(false);
    }
  }

  const toggleYear = (y: number) => set("years", d.years.includes(y) ? d.years.filter((x) => x !== y) : [...d.years, y].sort());
  const toggleDept = (x: string) => set("departments", d.departments.includes(x) ? d.departments.filter((y) => y !== x) : [...d.departments, x]);
  const chip = (on: boolean) => `flex cursor-pointer items-center gap-2 rounded-lg border px-3.5 py-2 text-sm transition ${on ? "border-primary/40 bg-primary/5 font-medium" : "bg-background hover:bg-muted/50"}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[92vh] max-h-[92vh] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-3xl">
        <DialogHeader className="space-y-1 border-b bg-muted/40 px-6 py-5 pr-14 text-left">
          <DialogTitle className="text-xl font-semibold">Create Event</DialogTitle>
          <DialogDescription>{cell.name} · {audience === "COLLEGE" ? "Whole college. The Principal decides." : "Your department. The Faculty Head decides, then your HOD; the Principal is informed."}</DialogDescription>
        </DialogHeader>
        <div className="flex shrink-0 overflow-x-auto border-b bg-background px-3" role="tablist" aria-label="Event sections">
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={`relative flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-3.5 text-sm transition-colors ${tab === t.key ? "border-foreground font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
              <t.icon className="h-4 w-4" />{t.label}
              {tried && missing[t.key] && <span className="h-1.5 w-1.5 rounded-full bg-destructive" aria-label="Required fields missing" />}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-8 overflow-y-auto bg-background px-6 py-6">
          {tab === "details" && (<>
            <Section icon={Star} title="Basic Info">
              <Field label="Event Title" required><Input className={control} maxLength={150} placeholder="e.g. Cloud Study Jams" value={d.title} onChange={(e) => set("title", e.target.value)} /></Field>
              <Field label="Description" required><Textarea rows={5} maxLength={3000} className="rounded-lg bg-background shadow-none" placeholder="Describe the event..." value={d.description} onChange={(e) => set("description", e.target.value)} /></Field>
            </Section>
            <Section icon={Sparkles} title="Type & Mode">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Event Type"><select className={selectClass} value={d.eventType} onChange={(e) => set("eventType", e.target.value)}>{CELL_EVENT_TYPES.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></Field>
                <Field label="Mode"><select className={selectClass} value={d.mode} onChange={(e) => set("mode", e.target.value)}>{CELL_EVENT_MODES.map((t) => <option key={t} value={t}>{cap(t)}</option>)}</select></Field>
                <Field label="Open To"><div className={`${control} flex items-center text-muted-foreground`}>{audience === "COLLEGE" ? "Whole college" : "Your department"}</div></Field>
              </div>
            </Section>
            <Section icon={UserCog} title="Executive Board">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Organiser" required><Input className={control} maxLength={150} placeholder="Lead organiser" value={d.organiser} onChange={(e) => set("organiser", e.target.value)} /></Field>
                <Field label="Co-Organiser"><Input className={control} maxLength={150} placeholder="Co-organiser" value={d.coOrganiser} onChange={(e) => set("coOrganiser", e.target.value)} /></Field>
                <Field label="Facilitator"><Input className={control} maxLength={150} placeholder="Facilitator" value={d.facilitator} onChange={(e) => set("facilitator", e.target.value)} /></Field>
              </div>
            </Section>
          </>)}

          {tab === "schedule" && (<>
            <Section icon={CalendarDays} title="Date & Time">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="grid grid-cols-[1fr_8rem] gap-3"><Field label="Starts On" required><Input className={control} type="date" max={d.endDate || undefined} value={d.startDate} onChange={(e) => set("startDate", e.target.value)} /></Field><Field label="Time"><Input className={control} type="time" value={d.startTime} onChange={(e) => set("startTime", e.target.value)} /></Field></div>
                <div className="grid grid-cols-[1fr_8rem] gap-3"><Field label="Ends On" required><Input className={control} type="date" min={d.startDate || undefined} value={d.endDate} onChange={(e) => set("endDate", e.target.value)} /></Field><Field label="Time"><Input className={control} type="time" value={d.endTime} onChange={(e) => set("endTime", e.target.value)} /></Field></div>
              </div>
            </Section>
            <Section icon={MapPin} title="Venue" hint="The registration form, with its opening and closing time, is set up after the event is approved.">
              <Field label="Venue" required><Input className={control} maxLength={200} placeholder="e.g. C-Block First Floor Seminar Hall" value={d.venue} onChange={(e) => set("venue", e.target.value)} /></Field>
            </Section>
          </>)}

          {tab === "media" && (
            <Section icon={ImageIcon} title="Event Media" hint="A banner for the event page and a logo for its header.">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-dashed p-4"><DocumentUploadField label="Banner Image" value={d.bannerUrl || undefined} uploadEndpoint="/api/upload/event-doc" onUploaded={(u) => set("bannerUrl", u)} onRemoved={() => set("bannerUrl", "")} /></div>
                <div className="rounded-xl border border-dashed p-4"><DocumentUploadField label="Logo" value={d.logoUrl || undefined} uploadEndpoint="/api/upload/event-doc" onUploaded={(u) => set("logoUrl", u)} onRemoved={() => set("logoUrl", "")} /></div>
              </div>
            </Section>
          )}

          {tab === "content" && (<>
            <Section icon={Tag} title="Tags"><Lines values={d.tags} onChange={(v) => set("tags", v)} placeholder="e.g. CloudComputing" max={20} addLabel="Add Tag" /></Section>
            <Section icon={Sparkles} title="Highlights"><Lines values={d.highlights} onChange={(v) => set("highlights", v)} placeholder="One highlight" max={20} addLabel="Add Highlight" /></Section>
            <Section icon={FileText} title="Expected Outcomes"><Field label="What participants take away" required><Textarea rows={4} maxLength={2000} className="rounded-lg bg-background shadow-none" value={d.outcomes} onChange={(e) => set("outcomes", e.target.value)} /></Field></Section>
          </>)}

          {tab === "eligibility" && (<>
            <Section icon={GraduationCap} title="Who Can Attend">
              <Field label="Years" required>
                <div className="flex flex-wrap gap-2">{[1, 2, 3, 4].map((y) => <label key={y} className={chip(d.years.includes(y))}><Checkbox checked={d.years.includes(y)} onCheckedChange={() => toggleYear(y)} />Year {y}</label>)}</div>
              </Field>
              {audience === "COLLEGE" ? (
                <Field label="Departments (none selected = all)">
                  <div className="flex flex-wrap gap-2">{departments.map((x) => <label key={x} className={chip(d.departments.includes(x))}><Checkbox checked={d.departments.includes(x)} onCheckedChange={() => toggleDept(x)} />{x}</label>)}</div>
                </Field>
              ) : <p className="rounded-lg border border-dashed px-3.5 py-3 text-sm text-muted-foreground">A department event is for your own department only.</p>}
            </Section>
            <Section icon={Users} title="Capacity"><Field label="Seats (leave blank for no limit)" className="sm:max-w-xs"><Input className={control} type="number" min={1} value={d.capacity} onChange={(e) => set("capacity", e.target.value)} /></Field></Section>
          </>)}

          {tab === "officials" && (
            <Section icon={Mic} title="Event Officials" hint="Add guests, speakers, and jury members for this event.">
              <div className="space-y-3 rounded-xl border border-dashed p-4">
                {d.officials.length === 0 && (
                  <button type="button" onClick={() => set("officials", [blankOfficial()])} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed py-8 text-xs font-semibold uppercase tracking-wide text-muted-foreground transition hover:bg-muted/40"><Plus className="h-4 w-4" />Add Your First Official</button>
                )}
                {d.officials.map((o, i) => (
                  <div key={i} className="space-y-4 rounded-xl border bg-card p-4">
                    <div className="flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Official {i + 1}</p>
                      <Button type="button" variant="ghost" size="sm" className="h-7 text-muted-foreground" aria-label={`Remove official ${i + 1}`} onClick={() => set("officials", d.officials.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove</Button></div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <Field label="Role" required><select className={selectClass} value={o.role} onChange={(e) => setOfficial(i, { role: e.target.value })}>{OFFICIAL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select></Field>
                      <Field label="Name" required><Input className={control} maxLength={150} placeholder="Full name" value={o.name} onChange={(e) => setOfficial(i, { name: e.target.value })} /></Field>
                      <Field label="Email" required><div className="relative"><Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className={`${control} pl-9`} type="email" maxLength={200} placeholder="email@example.com" value={o.email} onChange={(e) => setOfficial(i, { email: e.target.value })} /></div></Field>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Field label="Bio"><Input className={control} maxLength={500} placeholder="Short bio..." value={o.bio} onChange={(e) => setOfficial(i, { bio: e.target.value })} /></Field>
                      <Field label="Expertise"><Input className={control} maxLength={200} placeholder="Areas of expertise..." value={o.expertise} onChange={(e) => setOfficial(i, { expertise: e.target.value })} /></Field>
                      <Field label="Profile URL"><Input className={control} type="url" maxLength={300} placeholder="https://..." value={o.profileUrl} onChange={(e) => setOfficial(i, { profileUrl: e.target.value })} /></Field>
                      <Field label="LinkedIn URL"><Input className={control} type="url" maxLength={300} placeholder="https://linkedin.com/in/..." value={o.linkedinUrl} onChange={(e) => setOfficial(i, { linkedinUrl: e.target.value })} /></Field>
                    </div>
                  </div>
                ))}
                {d.officials.length > 0 && d.officials.length < 30 && <Button type="button" variant="outline" className="h-11 w-full" onClick={() => set("officials", [...d.officials, blankOfficial()])}><Plus className="mr-1.5 h-4 w-4" />Add Official</Button>}
              </div>
            </Section>
          )}

          {tab === "songs" && (
            <Section icon={Music} title="Songs" hint="Click Add beside each song to be played. Leave this empty if the event has no songs.">
              <SongPicker value={d.songIds} onChange={(v) => set("songIds", v)} />
            </Section>
          )}

          {tab === "faqs" && (
            <Section icon={HelpCircle} title="Frequently Asked Questions" hint="Answers to what participants usually ask.">
              <div className="space-y-3">
                {d.faqs.map((f, i) => (
                  <div key={i} className="space-y-3 rounded-xl border bg-card p-4">
                    <div className="flex gap-2"><Input className={control} placeholder="Question" maxLength={300} value={f.question} onChange={(e) => set("faqs", d.faqs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)))} />
                      <Button type="button" variant="ghost" size="icon" className="h-11 w-11 text-muted-foreground" aria-label="Remove" onClick={() => set("faqs", d.faqs.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button></div>
                    <Textarea rows={2} className="rounded-lg shadow-none" placeholder="Answer" maxLength={1000} value={f.answer} onChange={(e) => set("faqs", d.faqs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)))} />
                  </div>
                ))}
                {d.faqs.length < 30 && <Button type="button" variant="outline" className="h-11 w-full border-dashed text-muted-foreground" onClick={() => set("faqs", [...d.faqs, { question: "", answer: "" }])}><Plus className="mr-1.5 h-4 w-4" />Add FAQ</Button>}
              </div>
            </Section>
          )}

          {tab === "rules" && <Section icon={ShieldCheck} title="Rules and Guidelines" hint="What participants must follow."><Lines values={d.rules} onChange={(v) => set("rules", v)} placeholder="One rule" max={30} addLabel="Add Rule" /></Section>}
        </div>

        <div className="flex shrink-0 items-center gap-3 border-t bg-muted/40 px-6 py-4">
          <Button onClick={() => void submit()} loading={saving} className="h-10 px-5"><Save className="mr-2 h-4 w-4" />Create Event</Button>
          <Button variant="ghost" className="text-muted-foreground" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
