"use client";

import { useState } from "react";
import { Lock, Star, UploadCloud, Users } from "lucide-react";
import { DocumentUploadField } from "@/components/shared/DocumentUploadField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AUTO_FIELDS, isBlock, youtubeId, type AutoKey, type FormField, type ThemeKey } from "@/lib/cells/registration";
import { plainText } from "@/lib/cells/richText";
import { RichText } from "./RichText";
import { THEMES } from "./formTheme";

// The form as the student sees it (also the coordinator's preview): a coloured header card, the student's own details
// read-only and "shadowed", then one card per question. Only the answers are sent.

/** The look of a Google Forms answer box: no frame, a line underneath that thickens when it is being filled. */
const underline = "rounded-none border-0 border-b border-border bg-transparent px-0 shadow-none focus-visible:border-b-2 focus-visible:border-primary focus-visible:ring-0 disabled:opacity-70";
const selectClass = "h-10 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function FormHeaderCard({ title, description, theme, headerImageUrl, note, who, seatsLeft }: { title: string; description?: string; theme?: ThemeKey; headerImageUrl?: string; note?: string; who?: { name: string; email: string }; seatsLeft?: number | null }) {
  const t = THEMES[theme ?? "indigo"];
  return (
    <div className="space-y-3">
      {headerImageUrl && <img src={headerImageUrl} alt="" className="h-40 w-full rounded-xl border object-cover sm:h-52" />}
      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className={`h-3 ${t.bar}`} />
        <div className="space-y-3 px-6 pb-5 pt-5">
          <h2 className="text-3xl font-normal leading-tight tracking-tight">{title}</h2>
          {description && <p className="text-sm leading-relaxed text-foreground/80"><RichText html={description} /></p>}
        </div>
        {seatsLeft != null && seatsLeft > 0 && <p className={`flex items-center gap-2 border-t px-6 py-3 text-sm font-medium ${seatsLeft <= 10 ? "bg-amber-50 text-amber-900" : "bg-muted/40 text-foreground/80"}`}><Users className="h-4 w-4" />{seatsLeft <= 10 ? "Seats are filling fast. They are given in the order of registration." : "Seats are given in the order of registration."}</p>}
        {who && (
          <div className="flex items-center gap-3 border-t px-6 py-3.5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${t.soft} ${t.text}`}>{(who.name || "?").charAt(0).toUpperCase()}</span>
            <div className="min-w-0 text-sm"><p className="truncate font-medium">{who.name || "Student"}{who.email ? <span className="font-normal text-muted-foreground"> · {who.email}</span> : null}</p><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="h-3 w-3" />Details come from your student record</p></div>
          </div>
        )}
        {note && <p className="border-t px-6 py-3.5 text-sm text-destructive">{note}</p>}
      </div>
    </div>
  );
}

/** A block with no answer: a title with text, a picture, a video or a section heading. Shared by the student form and the builder. */
export function BlockView({ f, theme }: { f: FormField; theme?: ThemeKey }) {
  const t = THEMES[theme ?? "indigo"];
  if (f.type === "SECTION") return (
    <div className="overflow-hidden rounded-xl border bg-card"><div className={`px-5 py-2 text-xs font-medium uppercase tracking-wide text-white ${t.bar}`}>Section</div>
      <div className="space-y-1 p-5"><h3 className="text-lg font-semibold">{f.label || "Untitled section"}</h3>{f.description && <p className="text-sm leading-relaxed text-muted-foreground"><RichText html={f.description} /></p>}</div></div>
  );
  if (f.type === "TITLE") return (
    <div className={`space-y-1 rounded-xl border border-l-4 bg-card p-5 ${t.accent}`}><h3 className="text-base font-semibold">{f.label || "Untitled"}</h3>{f.description && <p className="text-sm leading-relaxed text-muted-foreground"><RichText html={f.description} /></p>}</div>
  );
  if (f.type === "IMAGE") return (
    <figure className="space-y-2 overflow-hidden rounded-xl border bg-card p-3">
      {f.url ? <img src={f.url} alt={f.label || ""} className="max-h-96 w-full rounded-lg object-contain" /> : <div className="flex h-32 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">No picture yet</div>}
      {f.label && <figcaption className="px-1 text-center text-xs text-muted-foreground">{f.label}</figcaption>}
    </figure>
  );
  const id = f.type === "VIDEO" && f.url ? youtubeId(f.url) : null;
  return (
    <figure className="space-y-2 overflow-hidden rounded-xl border bg-card p-3">
      {id ? <div className="aspect-video overflow-hidden rounded-lg bg-black"><iframe src={`https://www.youtube-nocookie.com/embed/${id}`} title={f.label || "Video"} className="h-full w-full" allow="encrypted-media; picture-in-picture" allowFullScreen loading="lazy" /></div>
        : <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">Paste a YouTube link</div>}
      {f.label && <figcaption className="px-1 text-center text-xs text-muted-foreground">{f.label}</figcaption>}
    </figure>
  );
}

/** The picture a coordinator put under a question. */
export function QuestionImage({ url }: { url?: string }) {
  return url ? <img src={url} alt="" className="max-h-72 max-w-full rounded-lg border object-contain" /> : null;
}

const isOther = (v: string) => v.startsWith("Other:");
const otherText = (v: string) => v.replace(/^Other:\s?/, "");

/** One choice: its marker, its words and its picture, if it has one. */
function ChoiceRow({ f, j, o, marker }: { f: FormField; j: number; o: string; marker: React.ReactNode }) {
  const img = f.optionImages?.[j];
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm">{marker}<span className="space-y-2"><span className="block pt-px">{o}</span>{img && <img src={img} alt="" className="h-24 max-w-[16rem] rounded-md border object-cover" />}</span></label>
  );
}

/** One question's answer control, used by the student form and by the builder's inactive cards. */
export function AnswerControl({ f, value, onChange, disabled }: { f: FormField; value: string | string[] | undefined; onChange: (v: string | string[]) => void; disabled?: boolean }) {
  const str = typeof value === "string" ? value : "";
  const picked = Array.isArray(value) ? value : [];
  switch (f.type) {
    default: return null;
    case "TEXT": return <Input disabled={disabled} maxLength={300} className={`${underline} max-w-md`} placeholder="Your answer" value={str} onChange={(e) => onChange(e.target.value)} />;
    case "PARAGRAPH": return <Textarea disabled={disabled} rows={1} maxLength={2000} className={`${underline} min-h-9 max-w-xl resize-none [field-sizing:content]`} placeholder="Your answer" value={str} onChange={(e) => onChange(e.target.value)} />;
    case "NUMBER": return <Input disabled={disabled} type="number" placeholder="Your answer" className={`${underline} max-w-[12rem]`} value={str} onChange={(e) => onChange(e.target.value)} />;
    case "DATE": return <Input disabled={disabled} type="date" className={`${underline} max-w-[12rem]`} value={str} onChange={(e) => onChange(e.target.value)} />;
    case "TIME": return <Input disabled={disabled} type="time" className={`${underline} max-w-[10rem]`} value={str} onChange={(e) => onChange(e.target.value)} />;
    case "SELECT": return <select disabled={disabled} className={selectClass} value={str} aria-label={plainText(f.label)} onChange={(e) => onChange(e.target.value)}><option value="">Choose</option>{(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}</select>;
    case "RADIO": return (
      <div className="space-y-3" role="radiogroup" aria-label={plainText(f.label)}>{(f.options ?? []).map((o, j) => (
        <ChoiceRow key={j} f={f} j={j} o={o} marker={<input type="radio" disabled={disabled} className="mt-0.5 h-4 w-4 accent-primary" name={f.id} checked={str === o} onChange={() => onChange(o)} />} />
      ))}
        {f.hasOther && (
          <div className="flex items-center gap-3 text-sm">
            <input type="radio" disabled={disabled} className="h-4 w-4 accent-primary" name={f.id} aria-label="Other" checked={isOther(str)} onChange={() => onChange("Other: ")} />
            <span>Other:</span><Input disabled={disabled} className="h-8 max-w-xs" maxLength={100} value={isOther(str) ? otherText(str) : ""} onChange={(e) => onChange(`Other: ${e.target.value}`)} />
          </div>
        )}</div>
    );
    case "MULTISELECT": {
      const other = picked.find(isOther);
      return (
        <div className="space-y-3">{(f.options ?? []).map((o, j) => (
          <ChoiceRow key={j} f={f} j={j} o={o} marker={<Checkbox disabled={disabled} className="mt-0.5" checked={picked.includes(o)} onCheckedChange={() => onChange(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o])} />} />
        ))}
          {f.hasOther && (
            <div className="flex items-center gap-3 text-sm">
              <Checkbox disabled={disabled} aria-label="Other" checked={other !== undefined} onCheckedChange={() => onChange(other !== undefined ? picked.filter((x) => !isOther(x)) : [...picked, "Other: "])} />
              <span>Other:</span><Input disabled={disabled} className="h-8 max-w-xs" maxLength={100} value={other !== undefined ? otherText(other) : ""} onChange={(e) => onChange([...picked.filter((x) => !isOther(x)), `Other: ${e.target.value}`])} />
            </div>
          )}</div>
      );
    }
    case "RATING": {
      const max = f.scaleMax ?? 5, n = Number(str) || 0;
      return (
        <div className="flex gap-1" role="radiogroup" aria-label={plainText(f.label)}>{Array.from({ length: max }, (_, i) => i + 1).map((i) => (
          <button key={i} type="button" disabled={disabled} role="radio" aria-checked={n === i} aria-label={`${i} of ${max}`} onClick={() => onChange(String(i))} className="rounded p-0.5 transition hover:scale-110 disabled:hover:scale-100">
            <Star className={`h-8 w-8 ${i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/50"}`} />
          </button>
        ))}</div>
      );
    }
    case "FILE": return disabled
      ? <div className="flex h-10 max-w-xs items-center gap-2 rounded-md border border-dashed px-3 text-sm text-muted-foreground"><UploadCloud className="h-4 w-4" />Add file</div>
      : <DocumentUploadField label="File" value={str || undefined} uploadEndpoint="/api/upload/cell-form-file" onUploaded={(u) => onChange(u)} onRemoved={() => onChange("")} className="max-w-sm" />;
    case "GRID_RADIO":
    case "GRID_CHECK": {
      const radio = f.type === "GRID_RADIO", cols = f.columns ?? [], rows = f.rows ?? [];
      const has = (r: string, c: string) => picked.includes(`${r}: ${c}`);
      const toggle = (r: string, c: string) => {
        const key = `${r}: ${c}`;
        if (radio) onChange([...picked.filter((x) => !cols.some((cc) => x === `${r}: ${cc}`)), key]);
        else onChange(picked.includes(key) ? picked.filter((x) => x !== key) : [...picked, key]);
      };
      return (
        <div className="overflow-x-auto"><table className="w-full min-w-[20rem] text-sm">
          <thead><tr><th className="w-1/3" />{cols.map((c) => <th key={c} className="px-2 pb-2 text-center text-xs font-normal text-muted-foreground">{c}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r} className="border-t"><th className="py-2.5 pr-3 text-left font-normal">{r}</th>{cols.map((c) => (
              <td key={c} className="px-2 text-center">
                {radio ? <input type="radio" disabled={disabled} name={`${f.id}-${r}`} className="h-4 w-4 accent-primary" aria-label={`${r}: ${c}`} checked={has(r, c)} onChange={() => toggle(r, c)} />
                  : <Checkbox disabled={disabled} aria-label={`${r}: ${c}`} checked={has(r, c)} onCheckedChange={() => toggle(r, c)} />}
              </td>
            ))}</tr>
          ))}</tbody>
        </table></div>
      );
    }
    case "SCALE": {
      const max = f.scaleMax ?? 5;
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            {f.lowLabel && <span className="pb-2 text-xs text-muted-foreground">{f.lowLabel}</span>}
            {Array.from({ length: max }, (_, i) => String(i + 1)).map((n) => (
              <label key={n} className="flex cursor-pointer flex-col items-center gap-1.5 text-xs text-muted-foreground"><span>{n}</span><input type="radio" disabled={disabled} className="h-4 w-4 accent-primary" name={f.id} checked={str === n} onChange={() => onChange(n)} /></label>
            ))}
            {f.highLabel && <span className="pb-2 text-xs text-muted-foreground">{f.highLabel}</span>}
          </div>
        </div>
      );
    }
  }
}

export function RegistrationFormFill({ title, description, theme, headerImageUrl, seatsLeft, fields, autoFields, profile, initial, preview, submitting, submitLabel, onSubmit }: {
  title: string; description?: string; theme?: ThemeKey; headerImageUrl?: string; /** Seats still free (shown when few), none when unlimited or already registered. */ seatsLeft?: number | null; fields: FormField[]; autoFields: AutoKey[]; profile: Record<AutoKey, string>; initial?: Record<string, string | string[]>;
  preview?: boolean; submitting?: boolean; submitLabel?: string; onSubmit?: (answers: Record<string, string | string[]>) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string | string[]>>(initial ?? {});
  const set = (id: string, v: string | string[]) => setAnswers((a) => ({ ...a, [id]: v }));
  const t = THEMES[theme ?? "indigo"];
  const required = fields.filter((f) => !isBlock(f.type) && f.required);
  const answered = (f: FormField) => { const v = answers[f.id]; return Array.isArray(v) ? v.length > 0 : !!v?.trim(); };
  const done = required.filter(answered).length;

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSubmit?.(answers); }}>
      <FormHeaderCard title={title} description={description} theme={theme} headerImageUrl={headerImageUrl} who={{ name: profile.name, email: profile.email }} seatsLeft={seatsLeft} note={preview ? "This is what students will see." : "* Indicates required question"} />
      {required.length > 0 && (
        <div className="flex items-center gap-3 rounded-xl border bg-card px-6 py-3.5 shadow-sm" aria-live="polite">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full transition-all ${t.bar}`} style={{ width: `${Math.round((done / required.length) * 100)}%` }} /></div>
          <span className="shrink-0 text-xs text-muted-foreground">{done} of {required.length} required answered</span>
        </div>
      )}
      {autoFields.length > 0 && (
        <div className="space-y-4 rounded-xl border bg-card p-6 shadow-sm">
          <p className="text-sm font-medium">Your details <span className="font-normal text-muted-foreground">· filled in from your student record</span></p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {AUTO_FIELDS.filter(([k]) => autoFields.includes(k)).map(([k, label]) => (
              <div key={k} className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">{label}</p>
                <div role="textbox" aria-readonly="true" aria-label={label} className="flex h-10 cursor-not-allowed select-none items-center gap-2 rounded-md border border-dashed bg-muted/60 px-3 text-sm text-muted-foreground"><Lock className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{profile[k] || "N/A"}</span></div>
              </div>
            ))}
          </div>
        </div>
      )}
      {fields.map((f) => isBlock(f.type) ? <BlockView key={f.id} f={f} theme={theme} /> : (
        <div key={f.id} className={`space-y-4 rounded-xl border border-l-4 border-l-transparent bg-card p-6 shadow-sm transition-colors ${t.focusAccent}`}>
          <div><p className="text-base leading-snug">{f.label ? <RichText html={f.label} /> : "Untitled question"}{f.required && <span className="text-destructive"> *</span>}</p>{f.description && <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground"><RichText html={f.description} /></p>}</div>
          <QuestionImage url={f.imageUrl} />
          <AnswerControl f={f} value={answers[f.id]} onChange={(v) => set(f.id, v)} disabled={preview} />
        </div>
      ))}
      {!preview && (
        <div className="flex items-center justify-between gap-3 pt-2 pb-4">
          <Button type="submit" loading={submitting} className={t.solid}>{submitLabel ?? "Register"}</Button>
          <Button type="button" variant="ghost" className="text-muted-foreground" onClick={() => setAnswers({})}>Clear Form</Button>
        </div>
      )}
    </form>
  );
}
