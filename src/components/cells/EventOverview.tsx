"use client";

import { CalendarDays, CheckCircle2, Clock, GraduationCap, HelpCircle, MapPin, Music, ScrollText, Sparkles, Target, UserRound, Users } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { seatsLeftOf } from "@/lib/cells/registration";
import type { FormView } from "@/lib/cells/registrationService";
import type { CellEventPayload } from "@/lib/cells/types";
import { SongList } from "@/components/songs/SongList";
import { dmy } from "@/lib/utils";
import { MONTHS_SHORT, PHASE_LABEL, Pill, Tag, type EventPhase } from "./eventStatus";

// The full overview of an approved event, the same for everyone who may see it (students of its audience, faculty, coordinators,
// HODs, the Principal): a banner, the facts at a glance, then what the event is about, who runs it, the FAQs and the rules.
// A call-to-action (register, manage) is passed in by the page, since it differs by who is looking.

const when = (p: CellEventPayload) => {
  const sameDay = p.startAt.slice(0, 10) === p.endAt.slice(0, 10);
  return sameDay ? `${dmy(p.startAt.slice(0, 10))}, ${p.startAt.slice(11)} to ${p.endAt.slice(11)}` : `${dmy(p.startAt.slice(0, 10))}, ${p.startAt.slice(11)} to ${dmy(p.endAt.slice(0, 10))}, ${p.endAt.slice(11)}`;
};
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("");

function Section({ icon: Icon, title, children }: { icon: typeof Target; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><span className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon className="size-5" /></span>{title}</h3>
      {children}
    </section>
  );
}

function Fact({ icon: Icon, label, children }: { icon: typeof Clock; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3"><Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="break-words text-sm font-medium">{children}</p></div></div>
  );
}

function Person({ name, role, note, bio, links }: { name: string; role: string; note?: string; bio?: string; links?: string[] }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border bg-background p-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{initials(name) || <UserRound className="h-4 w-4" />}</span>
      <div className="min-w-0 space-y-0.5"><p className="truncate text-sm font-medium">{name}</p><p className="truncate text-xs text-muted-foreground">{role}{note ? ` · ${note}` : ""}</p>{bio && <p className="line-clamp-2 pt-1 text-xs text-muted-foreground">{bio}</p>}{links && links.length > 0 && <p className="flex gap-3 pt-1 text-xs">{links.map((u) => <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">{u.includes("linkedin") ? "LinkedIn" : "Profile"}</a>)}</p>}</div>
    </div>
  );
}

export function EventOverview({ payload: p, phase, form, registered, cta, open, onOpenChange }: {
  payload: CellEventPayload; phase: EventPhase; form: FormView | null; registered?: boolean; cta?: React.ReactNode; open: boolean; onOpenChange: (o: boolean) => void;
}) {
  const [, mo, day] = p.startAt.slice(0, 10).split("-");
  const audience = `Year ${[...p.years].sort().join(", ")}${p.departments.length ? ` · ${p.departments.join(", ")}` : " · all departments"}`;
  const people = [{ name: p.organiser, role: "Organiser" }, ...(p.coOrganiser ? [{ name: p.coOrganiser, role: "Co-organiser" }] : []), ...(p.facilitator ? [{ name: p.facilitator, role: "Facilitator" }] : [])];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] gap-0 overflow-y-auto p-0 sm:max-w-4xl">
        <DialogTitle className="sr-only">{p.title}</DialogTitle>
        <DialogDescription className="sr-only">Overview of the event {p.title}</DialogDescription>
        <div className="relative shrink-0 overflow-hidden border-b bg-muted">
          {p.bannerUrl && <img src={p.bannerUrl} alt="" className="h-48 w-full object-cover sm:h-60" />}
          <div className={p.bannerUrl ? "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-6 pt-16" : "p-6 pt-12"}>
            <div className="flex items-end gap-4">
              {p.logoUrl ? <img src={p.logoUrl} alt="" className="size-16 shrink-0 rounded-xl border bg-background object-contain" />
                : <span className="flex size-16 shrink-0 flex-col items-center justify-center rounded-xl border bg-background text-foreground"><span className="text-xs font-medium tracking-widest text-muted-foreground">{MONTHS_SHORT[Number(mo) - 1]}</span><span className="text-2xl font-semibold leading-none tabular-nums">{day}</span></span>}
              <div className={`min-w-0 space-y-2 ${p.bannerUrl ? "text-white" : "text-foreground"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <Pill tone={PHASE_LABEL[phase].tone} className={p.bannerUrl ? "bg-background" : ""}>{PHASE_LABEL[phase].text}</Pill>
                  <Tag>{p.eventType}</Tag><Tag>{p.mode}</Tag>
                  {p.audience === "COLLEGE" && <Pill tone="muted">Whole College</Pill>}
                </div>
                <h2 className="text-2xl font-semibold leading-tight tracking-tight">{p.title}</h2>
                <p className={`text-sm ${p.bannerUrl ? "text-white/85" : "text-muted-foreground"}`}>{p.cellName}{p.audience === "DEPARTMENT" && p.department ? ` · ${p.department}` : ""}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-8 p-5 sm:p-6 lg:grid-cols-[1fr_17rem]">
          <div className="space-y-7">
            <Section icon={Target} title="About the Event"><p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{p.description}</p>
              {p.tags.length > 0 && <div className="flex flex-wrap gap-1.5">{p.tags.map((t) => <span key={t} className="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t}</span>)}</div>}</Section>
            {p.highlights.length > 0 && <Section icon={Sparkles} title="Highlights"><ul className="space-y-2">{p.highlights.map((h, i) => <li key={i} className="flex gap-2.5 text-sm"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />{h}</li>)}</ul></Section>}
            {p.outcomes && <Section icon={GraduationCap} title="What You Will Take Away"><p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{p.outcomes}</p></Section>}
            <Section icon={Users} title="Who Is Running It">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">{people.map((x) => <Person key={x.role} {...x} />)}{p.resourcePersons.map((x, i) => <Person key={i} name={x.name} role={x.role ?? "Resource Person"} note={[x.expertise, x.designation, x.organisation].filter(Boolean).join(" · ")} bio={x.bio} links={[x.profileUrl, x.linkedinUrl].filter((u): u is string => !!u)} />)}</div>
            </Section>
            {!!p.songs?.length && <Section icon={Music} title={`Songs (${p.songs.length})`}><SongList songs={p.songs} /></Section>}
            {p.faqs.length > 0 && (
              <Section icon={HelpCircle} title="Frequently Asked Questions">
                <Accordion type="single" collapsible className="rounded-lg border px-4">{p.faqs.map((f, i) => (
                  <AccordionItem key={i} value={`f${i}`}><AccordionTrigger className="text-left text-sm">{f.question}</AccordionTrigger><AccordionContent className="whitespace-pre-line text-sm text-muted-foreground">{f.answer}</AccordionContent></AccordionItem>
                ))}</Accordion>
              </Section>
            )}
            {p.rules.length > 0 && <Section icon={ScrollText} title="Rules and Guidelines"><ol className="space-y-2">{p.rules.map((r, i) => <li key={i} className="flex gap-3 text-sm"><span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums">{i + 1}</span><span className="text-muted-foreground">{r}</span></li>)}</ol></Section>}
          </div>

          <aside className="lg:sticky lg:top-0 lg:self-start">
            <div className="space-y-4 rounded-xl border bg-muted p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">At a Glance</p>
              <Fact icon={CalendarDays} label="Date and Time">{when(p)}</Fact>
              <Fact icon={MapPin} label="Venue">{p.venue}</Fact>
              <Fact icon={GraduationCap} label="Open To">{audience}</Fact>
              <Fact icon={Users} label="Seats">{registered !== undefined
                ? (form?.capacity ? (seatsLeftOf(form) === 0 && !registered ? "Full" : (seatsLeftOf(form) ?? 99) <= 10 ? "Filling fast" : "Available") : "Available")
                : <>{form?.capacity ? (seatsLeftOf(form) === 0 ? `Full: all ${form.capacity} seats are taken` : `${seatsLeftOf(form)} of ${form.capacity} seats left`) : p.capacity ? `${p.capacity} seats` : "No limit"}{form && !form.capacity ? ` · ${form.registeredCount} registered` : ""}</>}</Fact>
              {form && <Fact icon={Clock} label="Registration">{form.state === "OPEN" ? `Open until ${dmy(form.closeAt.slice(0, 10))}, ${form.closeAt.slice(11)}` : form.state === "SCHEDULED" ? `Opens ${dmy(form.publishAt.slice(0, 10))}, ${form.publishAt.slice(11)}` : "Closed"}</Fact>}
              <Fact icon={UserRound} label="Raised By">{p.facultyName}</Fact>
              {registered && <Pill tone="green" className="w-full justify-center py-2 text-sm"><CheckCircle2 className="size-4" />You are registered</Pill>}
              {cta}
            </div>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
