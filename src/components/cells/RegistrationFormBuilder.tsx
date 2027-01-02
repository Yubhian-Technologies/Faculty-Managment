"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlignJustify, ArrowDown, ArrowUp, CalendarDays, Check, ChevronDown, CircleChevronDown, CircleDot, Circle, Clock, CloudUpload, Copy, Ellipsis, FileInput, Grid3x3, Grip, GripHorizontal, GripVertical, Hash, Heading, ImageIcon, LayoutTemplate, Minus, PlaySquare, Plus, Rows2, Square, SquareCheck, Star, Trash2, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { toast } from "@/hooks/useToast";
import { AUTO_FIELDS, FIELD_TYPE_GROUPS, FIELD_TYPE_LABELS, THEME_KEYS, isBlock, isChoice, isGrid, youtubeId, type AutoKey, type BlockType, type FieldType, type FormField, type ItemType, type ThemeKey } from "@/lib/cells/registration";
import { FORM_TEMPLATES, type FormTemplate } from "@/lib/cells/formTemplates";
import type { FormView } from "@/lib/cells/registrationService";
import type { CellEventRequest } from "@/lib/cells/types";
import { fetchMyForms, saveForm } from "./api";
import { RichText, RichTextField } from "./RichText";
import { AnswerControl, BlockView, QuestionImage, RegistrationFormFill } from "./RegistrationFormFill";
import { THEMES } from "./formTheme";

// The coordinator builds the registration form of an approved event the way a Google Form is built: pick a template (or start
// blank), give it a title, a colour and a header picture, then edit the question cards in place. The details every student has on
// record are filled in for them. The form opens and closes at the chosen times; students register in their own login in between.

const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
const newId = () => `q${Math.random().toString(36).slice(2, 8)}`;
const nowKey = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(" ", "T");
const ICONS: Record<ItemType, typeof Minus> = { TITLE: Heading, IMAGE: ImageIcon, VIDEO: PlaySquare, SECTION: Rows2, TEXT: Minus, PARAGRAPH: AlignJustify, RADIO: CircleDot, MULTISELECT: SquareCheck, SELECT: CircleChevronDown, FILE: CloudUpload, SCALE: Ellipsis, RATING: Star, GRID_RADIO: Grip, GRID_CHECK: Grid3x3, NUMBER: Hash, DATE: CalendarDays, TIME: Clock };

/** The picture button of Google Forms: a round icon with an "Add image" tooltip; it uploads the chosen file and hands back its address. */
function ImageButton({ onUploaded, label = "Add image", className = "" }: { onUploaded: (url: string) => void; label?: string; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function pick(file: File) {
    if (file.size > 4 * 1024 * 1024) { toast({ variant: "destructive", title: "The picture must be under 4 MB." }); return; }
    setBusy(true);
    try {
      const fd = new FormData(); fd.append("file", file);
      const res = await fetch("/api/upload/event-doc", { method: "POST", body: fd });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? "Unable to upload the picture.");
      onUploaded(data.url);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to upload the picture." });
    } finally { setBusy(false); }
  }
  return (
    <span className={`group/img relative inline-flex ${className}`}>
      <button type="button" aria-label={label} disabled={busy} onClick={() => input.current?.click()} className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground outline-none transition hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"><ImageIcon className="h-5 w-5" /></button>
      <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-20 mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-neutral-700 px-2 py-1 text-[11px] font-medium text-white opacity-0 transition group-hover/img:opacity-100">{busy ? "Uploading..." : label}</span>
      <input ref={input} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ""; }} />
    </span>
  );
}

/** A picture with a remove button on its corner. */
function Thumb({ url, onRemove, className = "max-h-56" }: { url: string; onRemove: () => void; className?: string }) {
  return (
    <span className="relative inline-block"><img src={url} alt="" className={`${className} max-w-full rounded-lg border object-contain`} />
      <button type="button" aria-label="Remove image" onClick={onRemove} className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm hover:text-foreground"><X className="h-3.5 w-3.5" /></button></span>
  );
}

/** The six-dot handle of Google Forms: drag a question (or choice) by it. */
function DragHandle({ horizontal, onDragStart, onDragEnd }: { horizontal?: boolean; onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void }) {
  const Ico = horizontal ? GripHorizontal : GripVertical;
  return <span draggable onDragStart={onDragStart} onDragEnd={onDragEnd} role="button" tabIndex={-1} aria-label="Drag to reorder" title="Drag to reorder" className="flex cursor-grab touch-none items-center justify-center text-muted-foreground/60 hover:text-foreground active:cursor-grabbing"><Ico className="h-5 w-5" /></span>;
}

/** The "type of answer" menu: the same groups and order as Google Forms, the current type highlighted. */
function TypeMenu({ value, onChange }: { value: FieldType; onChange: (t: FieldType) => void }) {
  const Cur = ICONS[value];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="Answer type" className="flex h-11 w-56 items-center gap-3 rounded-md border bg-background px-3 text-sm outline-none transition hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"><Cur className="h-5 w-5 text-muted-foreground" /><span className="flex-1 text-left">{FIELD_TYPE_LABELS[value]}</span><ChevronDown className="h-4 w-4 text-muted-foreground" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} className="max-h-[min(var(--radix-dropdown-menu-content-available-height),32rem)] w-64 overflow-y-auto overscroll-contain p-0 py-2">
        {value === "NUMBER" && <><DropdownMenuItem className="gap-4 rounded-none bg-primary/10 px-4 py-2.5" onSelect={() => onChange("NUMBER")}><Hash className="h-5 w-5 text-muted-foreground" />Number</DropdownMenuItem><DropdownMenuSeparator /></>}
        {FIELD_TYPE_GROUPS.map((g, gi) => (
          <div key={gi}>
            {gi > 0 && <DropdownMenuSeparator />}
            {g.map((t) => { const Ico = ICONS[t]; return (
              <DropdownMenuItem key={t} onSelect={() => onChange(t)} className={`gap-4 rounded-none px-4 py-2.5 text-sm ${t === value ? "bg-primary/10 font-medium" : ""}`}>
                <Ico className="h-5 w-5 text-muted-foreground" />{FIELD_TYPE_LABELS[t]}{t === value && <Check className="ml-auto h-4 w-4 text-primary" />}
              </DropdownMenuItem>
            ); })}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A list of short lines the coordinator edits (grid rows or columns, choices), with a marker in front of each. */
function LineList({ label, items, marker, onChange, min = 1 }: { label: string; items: string[]; marker: (i: number) => React.ReactNode; onChange: (v: string[]) => void; min?: number }) {
  return (
    <div className="space-y-1.5"><p className="text-xs font-medium text-muted-foreground">{label}</p>
      {items.map((o, j) => (
        <div key={j} className="flex items-center gap-2"><span className="flex w-5 justify-center text-xs text-muted-foreground">{marker(j)}</span>
          <Input className="h-8 border-0 border-b bg-transparent px-1 shadow-none focus-visible:ring-0" aria-label={`${label} ${j + 1}`} placeholder={`${label.replace(/s$/, "")} ${j + 1}`} maxLength={100} value={o} onChange={(e) => onChange(items.map((x, k) => (k === j ? e.target.value : x)))} />
          <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${label.toLowerCase().replace(/s$/, "")}`} disabled={items.length <= min} onClick={() => onChange(items.filter((_, k) => k !== j))}><X className="h-4 w-4" /></Button></div>
      ))}
      <button type="button" className="ml-7 text-sm text-primary hover:underline" onClick={() => onChange([...items, `${label.replace(/s$/, "")} ${items.length + 1}`])}>Add {label.toLowerCase().replace(/s$/, "")}</button>
    </div>
  );
}
const cloneFields = (fs: FormField[]) => fs.map((f) => ({ ...f, id: newId(), options: f.options ? [...f.options] : undefined }));

type Tab = "questions" | "settings" | "preview";

function MiniPreview({ t }: { t: FormTemplate }) {
  const th = THEMES[t.theme];
  return (
    <div className="h-24 overflow-hidden rounded-md border bg-muted/40 p-2">
      <div className="overflow-hidden rounded-sm border bg-card"><div className={`h-1.5 ${th.bar}`} /><div className="space-y-1 p-1.5"><div className="h-1.5 w-2/3 rounded bg-foreground/70" /><div className="h-1 w-1/2 rounded bg-muted-foreground/40" /></div></div>
      {t.fields.slice(0, 2).map((f) => <div key={f.id} className="mt-1 rounded-sm border bg-card p-1.5"><div className="h-1 w-1/2 rounded bg-muted-foreground/50" /></div>)}
      {t.fields.length === 0 && <div className="mt-1 rounded-sm border border-dashed bg-card/60 p-2" />}
    </div>
  );
}

export function RegistrationFormBuilder({ request, existing, open, onOpenChange, onSaved }: { request: CellEventRequest; existing: FormView | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const p = request.payload;
  const [tab, setTab] = useState<Tab>("questions");
  const [gallery, setGallery] = useState(!existing);
  const [title, setTitle] = useState(existing?.title ?? p.title);
  const [description, setDescription] = useState(existing?.description ?? "");
  const [theme, setTheme] = useState<ThemeKey>(existing?.theme ?? "indigo");
  const [headerImageUrl, setHeaderImageUrl] = useState(existing?.headerImageUrl ?? "");
  const [fields, setFields] = useState<FormField[]>(existing?.fields ?? []);
  const [active, setActive] = useState<string | null>(null);
  const [auto, setAuto] = useState<AutoKey[]>(existing?.autoFields ?? ["name", "email", "regdNo", "branch", "year", "mobile"]);
  const start = existing?.publishAt ?? nowKey();
  const [pub, setPub] = useState({ date: start.slice(0, 10), time: start.slice(11) });
  const end = existing?.closeAt ?? p.startAt;
  const [close, setClose] = useState({ date: end.slice(0, 10), time: end.slice(11) });
  const [capacity, setCapacity] = useState(existing?.capacity ? String(existing.capacity) : p.capacity ? String(p.capacity) : "");
  const [slotted, setSlotted] = useState(existing?.slotted ?? false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  // Drag and drop (the browser's own): a question by its handle, or a choice of one question by its handle.
  const [drag, setDrag] = useState<{ q: string; o?: number } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const mine = useQuery({ queryKey: ["cell-forms"], queryFn: fetchMyForms, enabled: importing, staleTime: 15_000 });
  const th = THEMES[theme];

  const patch = (id: string, x: Partial<FormField>) => setFields((f) => f.map((y) => (y.id === id ? { ...y, ...x } : y)));
  const move = (i: number, d: -1 | 1) => setFields((f) => { const j = i + d; if (j < 0 || j >= f.length) return f; const c = [...f]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  // New items go right after the one being edited (at the end when none is), like Google Forms.
  const insert = (items: FormField[]) => {
    setFields((x) => { const at = active ? x.findIndex((y) => y.id === active) + 1 : x.length; const n = [...x]; n.splice(at || x.length, 0, ...items); return n; });
    setActive(items[items.length - 1].id);
  };
  const add = (type: FieldType = "TEXT") => insert([{ id: newId(), label: "", type, required: false, options: isChoice(type) ? ["Option 1"] : undefined, scaleMax: type === "SCALE" || type === "RATING" ? 5 : undefined, rows: isGrid(type) ? ["Row 1"] : undefined, columns: isGrid(type) ? ["Column 1", "Column 2"] : undefined }]);
  const addBlock = (type: BlockType) => insert([{ id: newId(), label: "", type, required: false }]);
  const sections = (id: string) => fields.filter((f) => f.type === "SECTION").findIndex((f) => f.id === id) + 1;
  const moveTo = (fromId: string, toId: string) => setFields((x) => {
    const a = x.findIndex((y) => y.id === fromId), b = x.findIndex((y) => y.id === toId);
    if (a < 0 || b < 0 || a === b) return x;
    const c = [...x]; const [it] = c.splice(a, 1); c.splice(b, 0, it); return c;
  });
  // Choices and their pictures travel together (the pictures are a parallel list, "" for none).
  const choices = (f: FormField) => (f.options ?? []).map((o, k) => ({ o, img: f.optionImages?.[k] ?? "" }));
  const setChoices = (f: FormField, c: { o: string; img: string }[]) => patch(f.id, { options: c.map((x) => x.o), optionImages: c.some((x) => x.img) ? c.map((x) => x.img) : undefined });
  const dragStart = (e: React.DragEvent, q: string, o?: number) => {
    setDrag({ q, o }); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", q);
    const card = (e.currentTarget as HTMLElement).closest(o === undefined ? "[data-card]" : "[data-choice]"); if (card) e.dataTransfer.setDragImage(card, 24, 24);
  };
  const dragEnd = () => { setDrag(null); setOver(null); };
  const duplicate = (f: FormField) => setFields((x) => { const i = x.findIndex((y) => y.id === f.id); const c = { ...cloneFields([f])[0] }; const n = [...x]; n.splice(i + 1, 0, c); setActive(c.id); return n; });
  const changeType = (f: FormField, type: FieldType) => patch(f.id, { type, ...(type === "SELECT" ? { optionImages: undefined, hasOther: undefined } : {}), options: isChoice(type) ? (f.options?.length ? f.options : ["Option 1"]) : undefined, scaleMax: type === "SCALE" || type === "RATING" ? f.scaleMax ?? 5 : undefined, rows: isGrid(type) ? (f.rows?.length ? f.rows : ["Row 1"]) : undefined, columns: isGrid(type) ? (f.columns?.length ? f.columns : ["Column 1", "Column 2"]) : undefined });
  const applyTemplate = (t: FormTemplate) => {
    setTitle(t.title || p.title); setDescription(t.description); setTheme(t.theme); setAuto(t.autoFields); setFields(cloneFields(t.fields)); setActive(null); setGallery(false);
  };

  const body = () => ({
    title: title.trim() || undefined, description: description.trim() || undefined, theme, headerImageUrl: headerImageUrl || undefined,
    fields: fields.map((f) => ({ ...f, label: f.label.trim(), url: isBlock(f.type) ? f.url?.trim() || undefined : undefined, required: isBlock(f.type) ? false : f.required, description: f.description?.trim() || undefined, ...(isChoice(f.type) ? (() => { const c = choices(f).map((x) => ({ o: x.o.trim(), img: x.img })).filter((x) => x.o); return { options: c.map((x) => x.o), optionImages: f.type !== "SELECT" && c.some((x) => x.img) ? c.map((x) => x.img) : undefined, hasOther: f.type !== "SELECT" && f.hasOther ? true : undefined }; })() : { options: undefined, optionImages: undefined, hasOther: undefined }), imageUrl: f.imageUrl || undefined, scaleMax: f.type === "SCALE" || f.type === "RATING" ? f.scaleMax ?? 5 : undefined, rows: isGrid(f.type) ? (f.rows ?? []).map((o) => o.trim()).filter(Boolean) : undefined, columns: isGrid(f.type) ? (f.columns ?? []).map((o) => o.trim()).filter(Boolean) : undefined, lowLabel: f.type === "SCALE" ? f.lowLabel?.trim() || undefined : undefined, highLabel: f.type === "SCALE" ? f.highLabel?.trim() || undefined : undefined })),
    autoFields: auto, publishAt: `${pub.date}T${pub.time}`, closeAt: `${close.date}T${close.time}`, capacity: capacity ? Number(capacity) : undefined, slotted,
  });

  async function save() {
    setSaving(true);
    try {
      const f = await saveForm(request.id, body());
      toast({ variant: "success", title: f.state === "SCHEDULED" ? "Registration form scheduled." : "Registration form published." });
      onOpenChange(false); onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to save the registration form." });
    } finally { setSaving(false); }
  }

  const tabs: [Tab, string][] = [["questions", "Questions"], ["settings", "Settings"], ["preview", "Preview"]];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[94vh] max-h-[94vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogHeader className="border-b bg-background px-6 pb-0 pt-4 pr-12">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0"><DialogTitle className="truncate">Registration Form</DialogTitle><DialogDescription className="truncate">{p.title}</DialogDescription></div>
            <div className="flex items-center gap-2">
              {!gallery && <Button type="button" variant="outline" size="sm" onClick={() => setGallery(true)}><LayoutTemplate className="mr-1.5 h-4 w-4" />Templates</Button>}
              <Button size="sm" className={th.solid} onClick={() => void save()} loading={saving}>{existing ? "Save Form" : "Publish Form"}</Button>
            </div>
          </div>
          <div className="mt-3 flex gap-1" role="tablist" aria-label="Form sections">
            {tabs.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setGallery(false); }}
                className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${tab === k && !gallery ? `${th.text} border-current` : "border-transparent text-muted-foreground hover:text-foreground"}`}>{label}</button>
            ))}
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto bg-muted/30 px-4 py-6 sm:px-6">
          {gallery ? (
            <div className="mx-auto max-w-4xl space-y-4">
              <div className="flex items-center justify-between"><div><h3 className="text-base font-semibold">Start a New Form</h3><p className="text-sm text-muted-foreground">Pick a template. Everything in it can be changed.</p></div>
                {(existing || fields.length > 0 || title) && <Button variant="ghost" size="sm" onClick={() => setGallery(false)}><X className="mr-1 h-4 w-4" />Close</Button>}</div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {FORM_TEMPLATES.map((t) => (
                  <button key={t.key} type="button" onClick={() => applyTemplate(t)} className="group space-y-2 text-left">
                    <div className="rounded-lg transition group-hover:ring-2 group-hover:ring-primary/40"><MiniPreview t={t} /></div>
                    <div><p className="text-sm font-medium group-hover:text-primary">{t.label}</p><p className="text-xs text-muted-foreground">{t.blurb}</p></div>
                  </button>
                ))}
              </div>
            </div>
          ) : tab === "preview" ? (
            <div className="mx-auto max-w-2xl"><RegistrationFormFill title={title || p.title} description={description} theme={theme} headerImageUrl={headerImageUrl || undefined} fields={body().fields} autoFields={auto} profile={{ name: "Student Name", email: "student@example.edu", regdNo: "24XX1A0000", branch: p.department ?? "Branch", year: String(p.years[0] ?? 2), section: "A", mobile: "9000000000" }} preview /></div>
          ) : tab === "settings" ? (
            <div className="mx-auto max-w-2xl space-y-4">
              <section className="space-y-3 rounded-xl border bg-card p-5">
                <div><h3 className="text-sm font-semibold">Look</h3><p className="text-xs text-muted-foreground">The colour and picture students see on the form.</p></div>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Theme colour">{THEME_KEYS.map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={theme === k} aria-label={THEMES[k].label} onClick={() => setTheme(k)} className={`h-8 w-8 rounded-full ${THEMES[k].dot} ring-offset-2 transition ${theme === k ? "ring-2 ring-foreground/60" : "hover:scale-110"}`} />
                ))}</div>
                <DocumentUploadField label="Header Image" value={headerImageUrl || undefined} uploadEndpoint="/api/upload/event-doc" onUploaded={setHeaderImageUrl} onRemoved={() => setHeaderImageUrl("")} />
              </section>
              <section className="space-y-3 rounded-xl border bg-card p-5">
                <div><h3 className="text-sm font-semibold">Filled in automatically</h3><p className="text-xs text-muted-foreground">Taken from each student&apos;s own record. They cannot change these. Choose what to collect.</p></div>
                <div className="flex flex-wrap gap-2">{AUTO_FIELDS.map(([k, label]) => (
                  <label key={k} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition ${auto.includes(k) ? `${th.soft} ${th.text} border-transparent` : "bg-background"}`}><Checkbox checked={auto.includes(k)} onCheckedChange={() => setAuto((a) => (a.includes(k) ? a.filter((x) => x !== k) : [...a, k]))} />{label}</label>
                ))}</div>
              </section>
              <section className="space-y-3 rounded-xl border bg-card p-5">
                <div><h3 className="text-sm font-semibold">When registration is open</h3><p className="text-xs text-muted-foreground">A future opening time schedules the form: students are told when it opens. It must close before the event ends ({p.endAt.slice(0, 10).split("-").reverse().join("/")} {p.endAt.slice(11)}).</p></div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="grid grid-cols-[1fr_7rem] gap-2"><div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Opens On<RequiredMark required /></Label><Input type="date" value={pub.date} max={close.date || undefined} onChange={(e) => setPub((x) => ({ ...x, date: e.target.value }))} /></div><div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Time</Label><Input type="time" value={pub.time} onChange={(e) => setPub((x) => ({ ...x, time: e.target.value }))} /></div></div>
                  <div className="grid grid-cols-[1fr_7rem] gap-2"><div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Closes On<RequiredMark required /></Label><Input type="date" min={pub.date || undefined} value={close.date} onChange={(e) => setClose((x) => ({ ...x, date: e.target.value }))} /></div><div className="space-y-1.5"><Label className="text-xs text-muted-foreground">Time</Label><Input type="time" value={close.time} onChange={(e) => setClose((x) => ({ ...x, time: e.target.value }))} /></div></div>
                </div>
                <div className="space-y-1.5 sm:max-w-xs"><Label className="text-xs text-muted-foreground">Seats (leave blank for no limit)</Label><Input type="number" min={1} value={capacity} onChange={(e) => setCapacity(e.target.value)} /></div>
              </section>
              <section className="space-y-3 rounded-xl border bg-card p-5">
                <div><h3 className="text-sm font-semibold">Attendance By</h3><p className="text-xs text-muted-foreground">{slotted ? "After registration, the coordinators divide the students into time slots. A student is under permission, and marked present or absent, only for their own slot." : "Every registered student is under permission for the whole event time and is marked present or absent for the event."}</p></div>
                <SegmentedTabs value={slotted ? "slots" : "event"} onChange={(k) => setSlotted(k === "slots")} options={[{ key: "event", label: "Whole Event" }, { key: "slots", label: "Slots" }]} />
              </section>
            </div>
          ) : (
            <div className="mx-auto flex max-w-3xl items-start gap-3">
              <div className="min-w-0 flex-1 space-y-3">
                <div className="overflow-hidden rounded-xl border bg-card">
                  {headerImageUrl && <img src={headerImageUrl} alt="" className="h-32 w-full object-cover" />}
                  <div className={`h-2.5 ${th.bar}`} />
                  <div className="space-y-2 p-5">
                    <input aria-label="Form title" maxLength={150} placeholder="Form title" value={title} onChange={(e) => setTitle(e.target.value)} className="w-full border-0 border-b border-transparent bg-transparent pb-1 text-2xl font-semibold outline-none transition focus:border-foreground/30 hover:border-border" />
                    <RichTextField ariaLabel="Form description" placeholder="Form description" value={description} onChange={setDescription} className="px-0 py-1.5 text-sm text-muted-foreground" />
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="mr-1 text-xs text-muted-foreground">Filled in automatically:</span>
                      {AUTO_FIELDS.filter(([k]) => auto.includes(k)).map(([k, label]) => <span key={k} className={`rounded-full px-2.5 py-0.5 text-xs ${th.soft} ${th.text}`}>{label}</span>)}
                      {auto.length === 0 && <span className="text-xs text-muted-foreground">nothing</span>}
                      <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setTab("settings")}>Change</button>
                    </div>
                  </div>
                </div>

                {fields.length === 0 && <button type="button" onClick={() => add()} className="w-full rounded-xl border border-dashed bg-card py-10 text-sm text-muted-foreground transition hover:bg-muted/40">No extra questions yet. Students only confirm their own details. <span className="font-medium text-primary">Add a question</span></button>}

                {fields.map((f, i) => { const node = ((): React.ReactNode => {
                  const Icon = ICONS[f.type];
                  const on = active === f.id;
                  if (isBlock(f.type)) {
                    const bar = (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                        <div className="flex items-center gap-1">
                          <Button type="button" variant="ghost" size="sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                          <Button type="button" variant="ghost" size="sm" aria-label="Move down" disabled={i === fields.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                        </div>
                        <Button type="button" variant="ghost" size="sm" aria-label="Delete" onClick={() => { setFields((x) => x.filter((y) => y.id !== f.id)); setActive(null); }}><Trash2 className="mr-1.5 h-4 w-4" />Delete</Button>
                      </div>
                    );
                    if (!on) return (
                      <div key={f.id} role="button" tabIndex={0} onClick={() => setActive(f.id)} onKeyDown={(e) => { if (e.key === "Enter") setActive(f.id); }} className="cursor-pointer rounded-xl transition hover:ring-2 hover:ring-border">
                        <BlockView f={f.type === "SECTION" ? { ...f, label: f.label || `Section ${sections(f.id)}` } : f} theme={theme} />
                      </div>
                    );
                    return (
                      <div key={f.id} className={`space-y-4 rounded-xl border border-l-4 bg-card p-5 shadow-sm ${th.accent}`}>
                        <div className="-mt-3 flex justify-center"><DragHandle horizontal onDragStart={(e) => dragStart(e, f.id)} onDragEnd={dragEnd} /></div>
                        <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground"><Icon className="h-4 w-4" />{f.type === "SECTION" ? `Section ${sections(f.id)}` : f.type === "TITLE" ? "Title and Description" : f.type === "IMAGE" ? "Image" : "Video"}</p>
                        {(f.type === "TITLE" || f.type === "SECTION") && (<>
                          <Input autoFocus aria-label="Heading" placeholder={f.type === "SECTION" ? "Section title" : "Title"} maxLength={200} value={f.label} onChange={(e) => patch(f.id, { label: e.target.value })} className="h-11 bg-muted/40 text-base font-medium" />
                          <div className="rounded-md border bg-background px-3 py-2"><RichTextField ariaLabel="Description" placeholder="Description (optional)" value={f.description ?? ""} onChange={(d) => patch(f.id, { description: d })} className="text-sm" /></div>
                        </>)}
                        {f.type === "IMAGE" && (<>
                          <DocumentUploadField label="Picture" value={f.url} uploadEndpoint="/api/upload/event-doc" onUploaded={(u) => patch(f.id, { url: u })} onRemoved={() => patch(f.id, { url: undefined })} />
                          <Input aria-label="Caption" placeholder="Caption (optional)" maxLength={200} value={f.label} onChange={(e) => patch(f.id, { label: e.target.value })} />
                        </>)}
                        {f.type === "VIDEO" && (<>
                          <div className="space-y-1.5"><Label className="text-xs text-muted-foreground">YouTube Link</Label><Input autoFocus aria-label="YouTube link" placeholder="https://www.youtube.com/watch?v=..." maxLength={300} value={f.url ?? ""} onChange={(e) => patch(f.id, { url: e.target.value })} />
                            {f.url && !youtubeId(f.url) && <p className="text-xs text-muted-foreground">Paste a full YouTube link (youtube.com or youtu.be).</p>}</div>
                          {f.url && youtubeId(f.url) && <BlockView f={f} theme={theme} />}
                          <Input aria-label="Caption" placeholder="Caption (optional)" maxLength={200} value={f.label} onChange={(e) => patch(f.id, { label: e.target.value })} />
                        </>)}
                        {bar}
                      </div>
                    );
                  }
                  if (!on) return (
                    <div key={f.id} role="button" tabIndex={0} onClick={() => setActive(f.id)} onKeyDown={(e) => { if (e.key === "Enter") setActive(f.id); }} className="cursor-pointer space-y-3 rounded-xl border bg-card p-5 transition hover:shadow-sm">
                      <p className="flex items-center gap-2 text-sm font-medium"><Icon className="h-4 w-4 text-muted-foreground" />{f.label ? <RichText html={f.label} /> : "Untitled question"}{f.required && <span className="text-destructive">*</span>}</p>
                      {f.description && <p className="text-xs text-muted-foreground"><RichText html={f.description} /></p>}
                      <QuestionImage url={f.imageUrl} />
                      <div className="pointer-events-none"><AnswerControl f={f} value={undefined} onChange={() => {}} disabled /></div>
                    </div>
                  );
                  return (
                    <div key={f.id} className={`space-y-4 rounded-xl border border-l-4 bg-card p-5 shadow-sm ${th.accent}`}>
                      <div className="-mt-3 flex justify-center"><DragHandle horizontal onDragStart={(e) => dragStart(e, f.id)} onDragEnd={dragEnd} /></div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                        <div className="min-w-0 flex-1 rounded-t-md border-b-2 bg-muted/50 px-3 py-2.5 transition focus-within:border-primary"><RichTextField singleLine autoFocus ariaLabel="Question" placeholder="Question" value={f.label} onChange={(l) => patch(f.id, { label: l })} className="text-base" /></div>
                        <ImageButton onUploaded={(u) => patch(f.id, { imageUrl: u })} />
                        <TypeMenu value={f.type as FieldType} onChange={(t) => changeType(f, t)} />
                      </div>
                      {f.imageUrl && <Thumb url={f.imageUrl} onRemove={() => patch(f.id, { imageUrl: undefined })} />}
                      <div className="border-b px-1 pb-1 transition focus-within:border-primary"><RichTextField ariaLabel="Description" placeholder="Description (optional)" value={f.description ?? ""} onChange={(d) => patch(f.id, { description: d })} className="text-xs" /></div>

                      {isChoice(f.type) && (() => {
                        const list = choices(f);
                        const canPics = f.type !== "SELECT";
                        const marker = (j: number) => (f.type === "RADIO" ? <Circle className="h-5 w-5 text-muted-foreground" /> : f.type === "MULTISELECT" ? <Square className="h-5 w-5 text-muted-foreground" /> : <span className="w-5 text-center text-sm text-muted-foreground">{j + 1}.</span>);
                        return (
                          <div className="space-y-1">
                            {list.map((c, j) => (
                              <div key={j} data-choice
                                onDragOver={(e) => { if (drag?.q === f.id && drag.o !== undefined) { e.preventDefault(); setOver(`o:${f.id}:${j}`); } }}
                                onDragLeave={() => setOver((o) => (o === `o:${f.id}:${j}` ? null : o))}
                                onDrop={(e) => { if (drag?.q === f.id && drag.o !== undefined) { e.preventDefault(); e.stopPropagation(); const n = [...list]; const [it] = n.splice(drag.o, 1); n.splice(j, 0, it); setChoices(f, n); } dragEnd(); }}
                                className={`group/opt flex items-start gap-2 rounded-lg py-1 transition ${drag?.q === f.id && drag.o === j ? "opacity-40" : ""} ${over === `o:${f.id}:${j}` && drag?.o !== j ? "bg-primary/5 ring-1 ring-primary/40" : ""}`}>
                                <span className="flex h-9 w-5 items-center opacity-0 transition group-hover/opt:opacity-100 focus-within:opacity-100"><DragHandle onDragStart={(e) => { e.stopPropagation(); dragStart(e, f.id, j); }} onDragEnd={dragEnd} /></span>
                                <span className="flex h-9 items-center">{marker(j)}</span>
                                <div className="min-w-0 flex-1 space-y-2">
                                  <Input className="h-9 rounded-none border-0 border-b bg-transparent px-1 shadow-none focus-visible:border-primary focus-visible:ring-0" aria-label={`Option ${j + 1}`} placeholder={`Option ${j + 1}`} maxLength={100} value={c.o} onChange={(e) => setChoices(f, list.map((x, k) => (k === j ? { ...x, o: e.target.value } : x)))} />
                                  {c.img && <Thumb url={c.img} className="max-h-28" onRemove={() => setChoices(f, list.map((x, k) => (k === j ? { ...x, img: "" } : x)))} />}
                                </div>
                                {canPics && <ImageButton onUploaded={(u) => setChoices(f, list.map((x, k) => (k === j ? { ...x, img: u } : x)))} />}
                                <Button type="button" variant="ghost" size="icon" className="h-10 w-10 text-muted-foreground" aria-label="Remove option" disabled={list.length <= 1} onClick={() => setChoices(f, list.filter((_, k) => k !== j))}><X className="h-5 w-5" /></Button>
                              </div>
                            ))}
                            {f.hasOther && f.type !== "SELECT" && (
                              <div className="flex items-center gap-2 py-1"><span className="w-5" /><span className="flex h-9 items-center">{marker(list.length)}</span>
                                <span className="flex-1 border-b px-1 py-2 text-sm text-muted-foreground">Other...</span>
                                <Button type="button" variant="ghost" size="icon" className="h-10 w-10 text-muted-foreground" aria-label="Remove Other" onClick={() => patch(f.id, { hasOther: undefined })}><X className="h-5 w-5" /></Button></div>
                            )}
                            <div className="flex items-center gap-2 py-1"><span className="w-5" /><span className="flex h-9 items-center">{marker(list.length + (f.hasOther ? 1 : 0))}</span>
                              <button type="button" className="px-1 text-sm text-muted-foreground hover:text-foreground" onClick={() => setChoices(f, [...list, { o: `Option ${list.length + 1}`, img: "" }])}>Add option</button>
                              {canPics && f.type !== "SELECT" && !f.hasOther && <><span className="text-sm">or</span><button type="button" className="text-sm font-medium text-blue-600 hover:underline" onClick={() => patch(f.id, { hasOther: true })}>Add &quot;Other&quot;</button></>}
                            </div>
                          </div>
                        );
                      })()}
                      {isGrid(f.type) && (
                        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                          <LineList label="Rows" items={f.rows ?? []} marker={(j) => j + 1} onChange={(rows) => patch(f.id, { rows })} />
                          <LineList label="Columns" items={f.columns ?? []} min={2} marker={() => (f.type === "GRID_RADIO" ? <Circle className="h-4 w-4" /> : <Square className="h-4 w-4" />)} onChange={(columns) => patch(f.id, { columns })} />
                        </div>
                      )}
                      {f.type === "RATING" && (
                        <div className="space-y-3 text-sm">
                          <div className="flex items-center gap-2"><span className="text-muted-foreground">Stars</span>
                            <select className={`${selectClass} w-20`} aria-label="Number of stars" value={f.scaleMax ?? 5} onChange={(e) => patch(f.id, { scaleMax: Number(e.target.value) })}>{[3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
                          <div className="pointer-events-none"><AnswerControl f={f} value={undefined} onChange={() => {}} disabled /></div>
                        </div>
                      )}
                      {f.type === "SCALE" && (
                        <div className="space-y-2 text-sm">
                          <div className="flex items-center gap-2"><span className="text-muted-foreground">From 1 to</span>
                            <select className={`${selectClass} w-20`} aria-label="Highest value" value={f.scaleMax ?? 5} onChange={(e) => patch(f.id, { scaleMax: Number(e.target.value) })}>{[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><Input className="h-8" placeholder="Label for 1 (optional)" maxLength={40} value={f.lowLabel ?? ""} onChange={(e) => patch(f.id, { lowLabel: e.target.value })} /><Input className="h-8" placeholder={`Label for ${f.scaleMax ?? 5} (optional)`} maxLength={40} value={f.highLabel ?? ""} onChange={(e) => patch(f.id, { highLabel: e.target.value })} /></div>
                        </div>
                      )}
                      {!isChoice(f.type) && !isGrid(f.type) && f.type !== "SCALE" && f.type !== "RATING" && <div className="pointer-events-none"><AnswerControl f={f} value={undefined} onChange={() => {}} disabled /></div>}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                        <div className="flex items-center gap-1">
                          <Button type="button" variant="ghost" size="sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                          <Button type="button" variant="ghost" size="sm" aria-label="Move down" disabled={i === fields.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                        </div>
                        <div className="flex items-center gap-3">
                          <Button type="button" variant="ghost" size="sm" aria-label="Duplicate question" onClick={() => duplicate(f)}><Copy className="h-4 w-4" /></Button>
                          <Button type="button" variant="ghost" size="sm" aria-label="Delete question" onClick={() => { setFields((x) => x.filter((y) => y.id !== f.id)); setActive(null); }}><Trash2 className="h-4 w-4" /></Button>
                          <span className="h-5 w-px bg-border" />
                          <label className="flex cursor-pointer items-center gap-2 text-sm">Required<Switch checked={f.required} onCheckedChange={(v) => patch(f.id, { required: v })} /></label>
                        </div>
                      </div>
                    </div>
                  );
                })(); return (
                  <div key={f.id} data-card
                    onDragOver={(e) => { if (drag && drag.o === undefined) { e.preventDefault(); setOver(`q:${f.id}`); } }}
                    onDragLeave={() => setOver((o) => (o === `q:${f.id}` ? null : o))}
                    onDrop={(e) => { if (drag && drag.o === undefined) { e.preventDefault(); moveTo(drag.q, f.id); } dragEnd(); }}
                    className={`rounded-xl transition ${drag?.o === undefined && drag?.q === f.id ? "opacity-40" : ""} ${over === `q:${f.id}` && drag?.q !== f.id ? "ring-2 ring-primary/50 ring-offset-2" : ""}`}>{node}</div>
                ); })}
              </div>
              <div className="sticky top-0 flex flex-col gap-0.5 rounded-xl border bg-card p-1.5 shadow-sm" role="toolbar" aria-label="Add to form">
                {([
                  [Plus, "Add Question", () => add()],
                  [FileInput, "Import Questions", () => setImporting(true)],
                  [Heading, "Add Title and Description", () => addBlock("TITLE")],
                  [ImageIcon, "Add Image", () => addBlock("IMAGE")],
                  [PlaySquare, "Add Video", () => addBlock("VIDEO")],
                  [Rows2, "Add Section", () => addBlock("SECTION")],
                ] as [typeof Plus, string, () => void][]).map(([Ico, label, run]) => (
                  <Button key={label} type="button" variant="ghost" size="icon" aria-label={label} title={label} className="h-10 w-10 text-muted-foreground hover:text-foreground" onClick={run}><Ico className="h-5 w-5" /></Button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
      <Dialog open={importing} onOpenChange={setImporting}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Import Questions</DialogTitle><DialogDescription>Copy the questions of an earlier registration form into this one.</DialogDescription></DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {mine.isLoading && <p className="py-6 text-center text-sm text-muted-foreground">Loading...</p>}
            {mine.isError && <p className="py-6 text-center text-sm text-muted-foreground">Unable to load your forms. Try again.</p>}
            {(mine.data ?? []).filter((f) => f.eventId !== request.id && f.fields.length > 0).map((f) => (
              <button key={f.eventId} type="button" onClick={() => { insert(cloneFields(f.fields)); setImporting(false); toast({ variant: "success", title: "Questions imported." }); }}
                className="flex w-full items-center justify-between gap-3 rounded-lg border bg-card p-3 text-left transition hover:bg-muted/50">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{f.title || f.event.title}</p><p className="truncate text-xs text-muted-foreground">{f.event.title}</p></div>
                <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">{f.fields.length} {f.fields.length === 1 ? "item" : "items"}</span>
              </button>
            ))}
            {mine.data && mine.data.filter((f) => f.eventId !== request.id && f.fields.length > 0).length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No earlier forms with questions yet.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
