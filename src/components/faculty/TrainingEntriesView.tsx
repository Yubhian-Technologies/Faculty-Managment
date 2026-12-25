"use client";

import { useMemo, useState } from "react";
import { SubLabel, OptionalField, Field, DocField, hasValue } from "@/components/shared/ProfileFieldPrimitives";
import { FACT_GRID_COLS_4 } from "@/components/shared/factGrid";
import { trainingEntryHidesBeneficiaries, trainingEntryUsesWeeks } from "@/components/faculty/TrainingEntryFields";
import { normalizeResourcePersonsDetails } from "@/lib/faculty/resourcePersons";
import { summarizeTraining, sortTrainingLatestFirst, type TrainingTypeRow } from "@/lib/faculty/trainingSummary";
import { formatDate } from "@/lib/utils";
import {
  TRAINING_ENTRY_TYPE_LABELS, TRAINING_PARTICIPATION_ROLE_LABELS, CERTIFICATION_TYPE_LABELS,
  TRAINING_PROGRAM_LEVEL_LABELS, TRAINING_PROGRAM_MODE_LABELS,
} from "@/types";
import type { TrainingEntry, TrainingEntryType } from "@/types";

// Professional Development & Certifications > "FDPs, Workshops, MOOCs & Certifications", read-only:
// an overview of counts (click a type to filter the list), then one card per entry, newest first.
// Every field the old plain grid showed is still shown here - only the layout changed.

// "Students - CSE - Yr 2 (A: 40, B: 38)": who this program served (the edit form captures the full breakdown).
function beneficiarySummary(t: TrainingEntry): string | undefined {
  if (t.beneficiaries === "STUDENTS") {
    const parts = (t.beneficiaryDepartments ?? []).map(
      (d) => `${d.courseName} - ${d.department} Yr ${d.year} (${d.sections.map((s) => `${s.sectionName}: ${s.count}`).join(", ")})`
    );
    return parts.length > 0 ? `Students - ${parts.join("; ")}` : "Students";
  }
  if (t.beneficiaries === "FACULTY") return "Faculty";
  return undefined;
}

// A labelled value that spans two columns (long text), and leaves no empty cell behind when there is no value.
function Wide({ label, value, full = false }: { label: string; value: string | number | undefined | null; full?: boolean }) {
  if (!hasValue(value)) return null;
  return <div className={full ? "col-span-full" : "@xs:col-span-2"}><Field label={label} value={value} /></div>;
}

const BADGE = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium";

function typeText(t: TrainingEntry): string {
  const base = TRAINING_ENTRY_TYPE_LABELS[t.type] ?? t.type;
  return t.type === "OTHER" && t.pleaseSpecifyType ? `${base}: ${t.pleaseSpecifyType}` : base;
}

/** "30/06/2026 to 04/07/2026 · 5 days", "12 weeks", or the legacy year - whatever this entry has. */
function whenText(t: TrainingEntry): { main: string; sub?: string } | null {
  if (trainingEntryUsesWeeks(t)) {
    if (t.numberOfWeeks) return { main: `${t.numberOfWeeks} week${t.numberOfWeeks === 1 ? "" : "s"}` };
  } else if (t.fromDate) {
    const days = t.duration ? `${t.duration} day${t.duration === 1 ? "" : "s"}` : undefined;
    const range = t.toDate && t.toDate !== t.fromDate ? `${formatDate(t.fromDate)} to ${formatDate(t.toDate)}` : formatDate(t.fromDate);
    return { main: range, sub: days };
  }
  if (!t.fromDate && t.year) return { main: String(t.year) };
  return null;
}

function TrainingEntryCard({ t, ownerName }: { t: TrainingEntry; ownerName?: string }) {
  const hideBeneficiaries = trainingEntryHidesBeneficiaries(t);
  const conducted = t.participatedOrConducted === "CONDUCTED";
  const when = whenText(t);
  const resourcePersons = normalizeResourcePersonsDetails(t.resourcePersonsDetails);
  return (
    <article className="@container rounded-xl border bg-card shadow-sm">
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap gap-1.5">
              <span className={`${BADGE} border-primary/20 bg-primary/10 text-primary`}>{typeText(t)}</span>
              {t.type === "CERTIFICATION" && t.certificationType && (
                <span className={`${BADGE} border-primary/20 bg-primary/5 text-primary`}>{CERTIFICATION_TYPE_LABELS[t.certificationType]}</span>
              )}
              {t.type !== "MOOC" && t.participatedOrConducted && (
                <span className={`${BADGE} ${conducted ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-sky-200 bg-sky-50 text-sky-700"}`}>
                  {TRAINING_PARTICIPATION_ROLE_LABELS[t.participatedOrConducted]}
                </span>
              )}
              {t.nationalInternational && <span className={`${BADGE} bg-muted/40 text-muted-foreground`}>{TRAINING_PROGRAM_LEVEL_LABELS[t.nationalInternational]}</span>}
              {t.modeOfTheProgram && <span className={`${BADGE} bg-muted/40 text-muted-foreground`}>{TRAINING_PROGRAM_MODE_LABELS[t.modeOfTheProgram]}</span>}
            </div>
            <h4 className="break-words text-base font-semibold leading-snug">{t.titleOfTheProgram || <span className="font-normal text-muted-foreground">Untitled program</span>}</h4>
          </div>
          {when && (
            <div className="shrink-0 text-left text-sm @lg:text-right">
              <p className="font-medium tabular-nums">{when.main}</p>
              {when.sub && <p className="text-xs text-muted-foreground">{when.sub}</p>}
            </div>
          )}
        </div>

        <div className={`grid gap-3 ${FACT_GRID_COLS_4}`}>
          {conducted && (
            <OptionalField label="Name of the Faculty / Coordinator" value={t.nameOfTheFacultyCoordinator || (t.isCoConductedCopy ? t.ownerFacultyName : ownerName)} />
          )}
          <Wide label="Place" value={t.place} />
          {!hideBeneficiaries && (
            <>
              <Wide label="Beneficiaries" value={beneficiarySummary(t)} />
              {t.beneficiaries && <OptionalField label="Total Count" value={t.totalCount} />}
              {t.beneficiaries === "FACULTY" && <OptionalField label="Internal Count" value={t.internalCount} />}
              {t.beneficiaries === "FACULTY" && <OptionalField label="External Count" value={t.externalCount} />}
              <OptionalField label="Number of Resource Persons" value={t.numberOfResourcePersons} />
              <Wide label="Resource Persons - Details" value={resourcePersons.length > 0 ? resourcePersons.map((d, i) => `${i + 1}. ${d}`).join(", ") : undefined} />
            </>
          )}
          {conducted && (t.coConductingFaculty ?? []).length > 0 && (
            <Wide label="Co-Conducting Faculty" value={t.coConductingFaculty!.map((c) => `${c.order}. ${c.name} (${c.department})`).join(", ")} />
          )}
          {t.participatedOrConducted === "PARTICIPATED" && <Wide label="Remark" value={t.remark} />}
          <Wide label="Other Details" value={t.otherDetails} full />
          <DocField label="Certificate" url={t.certificateUrl} />
          <DocField label="Brochure" url={t.brochureUrl} />
        </div>
      </div>
    </article>
  );
}

function CountTile({ label, count, sub, selected, onClick }: { label: string; count: number; sub?: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
        selected ? "border-primary bg-primary/10" : "bg-card hover:border-primary/40 hover:bg-muted/40"
      }`}
    >
      <p className="text-2xl font-bold leading-none tabular-nums">{count}</p>
      <p className="mt-1.5 text-xs font-medium">{label}</p>
      {sub && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{sub}</p>}
    </button>
  );
}

function roleSub(r: TrainingTypeRow): string | undefined {
  if (r.participated + r.conducted === 0) return undefined;
  return [r.participated > 0 ? `${r.participated} participated` : "", r.conducted > 0 ? `${r.conducted} conducted` : ""].filter(Boolean).join(" · ");
}

// Only the figures that have a count: a row at 0 is left out, and a box with no rows is not drawn at all.
function FactList({ title, rows }: { title: string; rows: { label: string; value: number }[] }) {
  const shown = rows.filter((r) => r.value > 0);
  if (shown.length === 0) return null;
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <dl className="mt-2 space-y-1">
        {shown.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3 text-sm">
            <dt>{r.label}</dt>
            <dd className="font-semibold tabular-nums">{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function TrainingEntriesSection({ entries, ownerName }: { entries: TrainingEntry[]; ownerName?: string }) {
  const [filter, setFilter] = useState<TrainingEntryType | null>(null);
  const summary = useMemo(() => summarizeTraining(entries), [entries]);
  const sorted = useMemo(() => sortTrainingLatestFirst(entries), [entries]);
  const shown = filter ? sorted.filter((t) => t.type === filter) : sorted;
  const toggle = (type: TrainingEntryType) => setFilter((f) => (f === type ? null : type));

  return (
    <div className="space-y-3" id="pd-programs">
      <SubLabel>FDPs, Workshops, MOOCs &amp; Certifications</SubLabel>

      <div className="@container space-y-3 rounded-xl border bg-muted/20 p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-semibold">Overview</p>
          <p className="text-xs text-muted-foreground">Select a type to list only those; select it again to show all. Newest first.</p>
        </div>
        {/* Same column grid as the four boxes below, so the tiles and the boxes share their left and right edges. */}
        <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2 @4xl:grid-cols-4">
          {summary.byType.map((r) => (
            <CountTile key={r.type} label={TRAINING_ENTRY_TYPE_LABELS[r.type]} count={r.total} sub={roleSub(r)} selected={filter === r.type} onClick={() => toggle(r.type)} />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2 @4xl:grid-cols-4">
          <FactList title="Role" rows={[{ label: "Participated", value: summary.participated }, { label: "Conducted", value: summary.conducted }]} />
          <FactList title="Level" rows={[{ label: "National", value: summary.national }, { label: "International", value: summary.international }]} />
          <FactList title="Mode" rows={[{ label: "Online", value: summary.online }, { label: "Offline", value: summary.offline }, { label: "Hybrid", value: summary.hybrid }]} />
          <FactList
            title="Records"
            rows={[
              { label: "With certificate", value: summary.withCertificate },
              { label: "Certificate not uploaded", value: summary.withoutCertificate },
              { label: "Total days attended / conducted", value: summary.totalDays },
            ]}
          />
        </div>
        {summary.byYear.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">By year</span>
            {summary.byYear.map((y) => (
              <span key={y.year} className={`${BADGE} bg-card`}>{y.year} <span className="ml-1 font-semibold tabular-nums">{y.count}</span></span>
            ))}
            {summary.noYear > 0 && <span className={`${BADGE} bg-card text-muted-foreground`}>No date <span className="ml-1 font-semibold tabular-nums">{summary.noYear}</span></span>}
          </div>
        )}
      </div>

      {filter && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p>Showing <span className="font-semibold">{shown.length}</span> of {summary.total} · {TRAINING_ENTRY_TYPE_LABELS[filter]}</p>
          <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setFilter(null)}>Show all</button>
        </div>
      )}

      <div className="space-y-3">
        {shown.map((t, i) => <TrainingEntryCard key={t.id ?? `${t.type}-${t.fromDate ?? ""}-${i}`} t={t} ownerName={ownerName} />)}
      </div>
    </div>
  );
}
