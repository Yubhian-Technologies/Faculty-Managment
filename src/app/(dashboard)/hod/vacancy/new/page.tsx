"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { PostHeader } from "@/components/hiring/PostHeader";
import { FacultyRequirementPanel } from "@/components/shared/FacultyRequirementPanel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { designationLabel } from "@/lib/designations/config";
import { useAuthStore } from "@/store/authStore";
import { useMyDepartments } from "@/hooks/useMyDepartments";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { Check, Plus, Trash2 } from "lucide-react";
import type { FacultyRequirementResult } from "@/app/api/college/faculty-requirement/route";
import type { DesignationCatalogItem } from "@/types";

// ─── Position catalogue ──────────────────────────────────────────────────────
// Role options come from this college's own admin-curated Designation
// Catalog (see DesignationCatalogCard) - no hardcoded per-college-type list,
// no "Others" free-text escape hatch. Each entry's own optional `cadre` tag
// (Faculty only) drives the AICTE gap/surplus highlight, replacing the old
// separate HIRING_DESIGNATION_TO_CADRE map.

type Category = "TEACHING" | "SUPPORTING_STAFF";

const CATEGORY_LABELS: Record<Category, string> = {
  TEACHING: "Teaching",
  SUPPORTING_STAFF: "Supporting Staff",
};

const QUALIFICATION_OPTIONS = [
  "M.Tech",
  "Ph.D",
  "M.Phil",
  "MCA",
  "M.Sc",
  "MBA",
  "Others",
] as const;

// ─── Types ───────────────────────────────────────────────────────────────────

type PositionEntry = {
  key: string;
  category: Category | "";
  designation: string;
  requiredCount: number;
  availableCount: number;
  qualification: string;
  qualificationOther: string;
  justification: string;
  hodJustification: string;
};

function newEntry(): PositionEntry {
  return {
    key: Math.random().toString(36).slice(2),
    category: "",
    designation: "",
    requiredCount: 1,
    availableCount: 0,
    qualification: "",
    qualificationOther: "",
    justification: "",
    hodJustification: "",
  };
}

function resolvedQualification(entry: PositionEntry): string {
  return entry.qualification === "Others" ? entry.qualificationOther.trim() : entry.qualification;
}

type EntryField =
  | "category"
  | "designation"
  | "qualification"
  | "qualificationOther"
  | "requiredCount"
  | "availableCount"
  | "justification"
  | "hodJustification";

// Every problem with one position, in the order the fields appear, so Submit can list them all and
// move focus to the first one.
function entryErrors(entry: PositionEntry): [EntryField, string][] {
  const errors: [EntryField, string][] = [];
  if (!entry.category) errors.push(["category", "Select a position category."]);
  if (!entry.designation) errors.push(["designation", "Select a designation."]);
  if (!entry.qualification) errors.push(["qualification", "Select a required qualification."]);
  if (entry.qualification === "Others" && !entry.qualificationOther.trim()) errors.push(["qualificationOther", "Enter the qualification."]);
  if (!Number.isInteger(entry.requiredCount) || entry.requiredCount < 1) errors.push(["requiredCount", "Enter a whole number, 1 or more."]);
  if (!Number.isInteger(entry.availableCount) || entry.availableCount < 0) errors.push(["availableCount", "Enter a whole number, 0 or more."]);
  if (entry.justification.trim().length < 10) errors.push(["justification", "Enter a justification of at least 10 characters."]);
  if (entry.hodJustification.trim().length < 10) errors.push(["hodJustification", "Enter your justification of at least 10 characters."]);
  return errors;
}

const STEPS = ["Post", "Justification", "Review"] as const;
type Step = 1 | 2 | 3;
const stepOfField = (field: EntryField): Step => (field === "justification" || field === "hodJustification" ? 2 : 1);

const fieldId = (key: string, field: EntryField) => `vacancy-${field}-${key}`;

// A set of cards that behaves as one radio group: Tab reaches it once and the arrow keys change the choice.
function ChoiceCards<T extends string>({
  id, legend, name, value, options, onChange, error, required,
}: {
  id?: string;
  legend: string;
  name: string;
  value: T | "";
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
  error?: string;
  required?: boolean;
}) {
  return (
    <fieldset aria-describedby={error && id ? `${id}-error` : undefined}>
      <legend className="mb-2 text-sm font-medium">
        {legend}
        {required && <span className="text-destructive" aria-hidden> *</span>}
      </legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {options.map((o, i) => (
          <label
            key={o.value}
            className={cn(
              "flex min-w-0 cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
              value === o.value ? "border-primary bg-primary/10" : error ? "border-destructive" : "hover:bg-muted",
            )}
          >
            <input
              type="radio"
              id={i === 0 ? id : undefined}
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              required={required}
              className="sr-only"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{o.label}</span>
              {o.hint && <span className="block text-xs text-muted-foreground">{o.hint}</span>}
            </span>
            <Check className={cn("size-4 shrink-0 text-primary", value === o.value ? "opacity-100" : "opacity-0")} aria-hidden />
          </label>
        ))}
      </div>
      {error && id && <p id={`${id}-error`} className="mt-2 text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function NewVacancyPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  // The department this person is working in right now: the one picked in "Working as" for a head of several departments,
  // otherwise their one department. Not simply `user.department`, which is only the first of them.
  const myDepartments = useMyDepartments();
  const department = myDepartments[0] ?? user?.department ?? "";

  const [requirement, setRequirement] = useState<FacultyRequirementResult | null>(null);
  const [reqLoading, setReqLoading] = useState(true);
  const [entries, setEntries] = useState<PositionEntry[]>([newEntry()]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hiringMode, setHiringMode] = useState<"OFFLINE" | "ONLINE">("OFFLINE");
  const [designations, setDesignations] = useState<DesignationCatalogItem[]>([]);
  const [step, setStep] = useState<Step>(1);
  // Field errors of a step appear once the person tries to leave it, then clear as each field is corrected.
  const [checkedUpTo, setCheckedUpTo] = useState(0);

  // Switching department in "Working as" keeps this page mounted, so the form is started over for the new department
  // (its requirement summary and the figures typed into the justification belong to one department only).
  const [formDepartment, setFormDepartment] = useState(department);
  if (formDepartment !== department) {
    setFormDepartment(department);
    setRequirement(null);
    setReqLoading(true);
    setEntries([newEntry()]);
    setCheckedUpTo(0);
    setStep(1);
  }

  useEffect(() => {
    if (!department) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch(`/api/college/faculty-requirement?department=${encodeURIComponent(department)}`);
        const data = r.ok ? ((await r.json()) as FacultyRequirementResult) : null;
        if (!cancelled) setRequirement(data);
      } catch {
        // Non-fatal: the form renders without the requirement summary.
      } finally {
        if (!cancelled) setReqLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [department]);

  useEffect(() => {
    void (async () => {
      try {
        const r = await fetch("/api/college/designations");
        const data = await r.json() as { items?: DesignationCatalogItem[] };
        setDesignations((data.items ?? []).filter((d) => d.isActive));
      } catch {
        // Non-fatal - the role picker just stays empty until the admin's catalog loads.
      }
    })();
  }, []);

  function updateEntry(key: string, patch: Partial<PositionEntry>) {
    setEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  }

  function handleDesignationChange(key: string, val: string) {
    const patch: Partial<PositionEntry> = { designation: val };

    if (requirement) {
      const cadreKey = designations.find((d) => d.name === val)?.cadre;
      if (cadreKey) {
        const cadreRow = requirement.cadre.find((c) => c.key === cadreKey);
        if (cadreRow) {
          if (cadreRow.gap > 0) patch.requiredCount = cadreRow.gap;
          patch.availableCount = cadreRow.current;
          patch.justification =
            `Based on department student strength of ${requirement.totalStudents} students, ` +
            `the 1:${requirement.studentFacultyRatio} ratio requires ${requirement.totalRequired} faculty total. ` +
            `Applying the ${requirement.cadreRatio} cadre ratio, ${cadreRow.required} ${cadreRow.label} position(s) are required. ` +
            `Currently ${cadreRow.current} active. Shortage: ${cadreRow.gap} position(s).`;
        }
      }
    }
    updateEntry(key, patch);
  }

  function handleCategoryChange(key: string, val: Category) {
    updateEntry(key, {
      category: val,
      designation: "",
      requiredCount: 1,
      availableCount: 0,
      justification: "",
      hodJustification: "",
    });
  }

  function addEntry() {
    setEntries((prev) => [...prev, newEntry()]);
  }

  function removeEntry(key: string) {
    setEntries((prev) => prev.filter((e) => e.key !== key));
  }

  function focusField(key: string, field: EntryField) {
    const el = document.getElementById(fieldId(key, field));
    el?.focus();
    el?.scrollIntoView({ block: "center" });
  }

  // The first problem at or before `upTo`, shown on its own step with the field focused.
  function blockedBy(upTo: Step): boolean {
    setCheckedUpTo((current) => Math.max(current, upTo));
    for (const entry of entries) {
      const first = entryErrors(entry).find(([field]) => stepOfField(field) <= upTo);
      if (first) {
        flushSync(() => setStep(stepOfField(first[0])));
        focusField(entry.key, first[0]);
        return true;
      }
    }
    return false;
  }

  function goTo(next: Step) {
    if (next > step && blockedBy((next - 1) as Step)) return;
    setStep(next);
    window.scrollTo({ top: 0 });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Enter in a field moves on a step; only the Review step submits.
    if (step < 3) return goTo((step + 1) as Step);
    if (blockedBy(2)) return;

    setIsSubmitting(true);
    const sent: string[] = [];
    let failure = "";

    for (const entry of entries) {
      try {
        const res = await fetch("/api/college/vacancy-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            department,
            position: entry.designation,
            positionCategory: entry.category,
            hiringMode,
            requiredCount: entry.requiredCount,
            availableCount: entry.availableCount,
            qualification: resolvedQualification(entry),
            justification: entry.justification.trim(),
            hodJustification: entry.hodJustification.trim(),
            studentStrength: requirement?.totalStudents ?? 0,
            totalFacultyRequired: requirement?.totalRequired ?? 0,
            cadreRatioData: requirement?.cadre ?? [],
          }),
        });
        if (res.ok) {
          sent.push(entry.key);
        } else {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          failure = data?.error ?? "";
        }
      } catch {
        failure = "Check your connection.";
      }
    }

    setIsSubmitting(false);
    const failed = entries.length - sent.length;

    if (failed === 0) {
      toast({
        variant: "success",
        title: sent.length === 1 ? "Hiring request submitted." : `${sent.length} hiring requests submitted.`,
        description: "The Principal has been notified.",
      });
      router.push("/hod/pipeline");
      return;
    }
    // Keep only what was not sent, so submitting again never raises the same request twice.
    setEntries((prev) => prev.filter((entry) => !sent.includes(entry.key)));
    toast({
      variant: "destructive",
      title: sent.length > 0 ? `${sent.length} submitted, ${failed} not submitted` : "Unable to submit the request.",
      description: failure || "Try again.",
    });
  }

  const shownErrors = (entry: PositionEntry) => entryErrors(entry).filter(([field]) => stepOfField(field) <= checkedUpTo);
  const errorCount = entries.reduce((n, entry) => n + shownErrors(entry).filter(([field]) => stepOfField(field) === step).length, 0);

  return (
    <div className="w-full space-y-6">
      <PostHeader
        title="New Hiring Request"
        meta={department || "-"}
        status={{ stage: 1, waitingOn: "You", message: "Describe the post, justify it, then submit it to the Principal." }}
      />

      <ol className="flex flex-wrap gap-2" aria-label="Form steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <Button type="button" size="sm" variant={step === i + 1 ? "secondary" : "ghost"} aria-current={step === i + 1 ? "step" : undefined} onClick={() => goTo((i + 1) as Step)}>
              {i + 1}. {label}
            </Button>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        {/* First in reading order on every width; on wide screens it sits beside the form and stays in view. */}
        <aside aria-label="Faculty requirement" aria-busy={reqLoading} className="min-w-0 xl:sticky xl:top-20 xl:col-start-2 xl:row-start-1">
          {reqLoading ? (
            <div className="h-72 rounded-xl border animate-shimmer" />
          ) : requirement ? (
            <FacultyRequirementPanel data={requirement} highlightDesignation={null} />
          ) : (
            <Card>
              <CardContent className="p-4 text-sm text-muted-foreground">
                Unable to load the faculty requirement. You can still submit the request.
              </CardContent>
            </Card>
          )}
        </aside>

        <form onSubmit={handleSubmit} noValidate className="min-w-0 space-y-6 xl:col-start-1 xl:row-start-1">
          {errorCount > 0 && (
            <div role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">
              Unable to submit yet. {errorCount === 1 ? "1 field needs" : `${errorCount} fields need`} attention.
            </div>
          )}

          {/* Shared by every position submitted together */}
          <Card className={step === 1 ? undefined : "hidden"}>
            <CardContent className="p-4 sm:p-6">
              <ChoiceCards
                legend="Hiring Mode"
                name="hiring-mode"
                value={hiringMode}
                onChange={setHiringMode}
                options={[
                  { value: "OFFLINE", label: "Offline", hint: "In-person interview and demo class" },
                  { value: "ONLINE", label: "Online", hint: "Video call interview, no physical demo" },
                ]}
              />
            </CardContent>
          </Card>

          {entries.map((entry, idx) => {
            const roleOptions: readonly string[] =
              entry.category === "TEACHING"
                ? designations.filter((d) => d.category === "FACULTY").map((d) => d.name)
                : entry.category === "SUPPORTING_STAFF"
                ? designations.filter((d) => d.category === "TECHNICAL" || d.category === "NON_TECHNICAL").map((d) => d.name)
                : [];

            const highlightedCadre = entry.designation ? (designations.find((d) => d.name === entry.designation)?.cadre ?? null) : null;
            const cadre = highlightedCadre ? requirement?.cadre.find((c) => c.key === highlightedCadre) : undefined;
            const errors = Object.fromEntries(shownErrors(entry)) as Partial<Record<EntryField, string>>;
            const heading = entries.length > 1 ? `Position ${idx + 1}` : "Position Details";
            const id = (field: EntryField) => fieldId(entry.key, field);
            const describe = (field: EntryField, hint?: boolean) =>
              [hint ? `${id(field)}-hint` : "", errors[field] ? `${id(field)}-error` : ""].filter(Boolean).join(" ") || undefined;
            const fieldError = (field: EntryField) =>
              errors[field] && <p id={`${id(field)}-error`} className="text-xs text-destructive">{errors[field]}</p>;
            const invalid = (field: EntryField) => (errors[field] ? { "aria-invalid": true, className: "border-destructive" } : {});
            const required = <span className="text-destructive" aria-hidden> *</span>;

            return (
              <Card key={entry.key} role="group" aria-label={heading} className={step === 3 ? "hidden" : undefined}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-lg">
                      {heading}
                      {step === 2 && entry.designation && ` · ${designationLabel(entry.designation)}`}
                    </CardTitle>
                    {step === 1 && entries.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-10 text-destructive hover:text-destructive"
                        onClick={() => removeEntry(entry.key)}
                        aria-label={`Remove position ${idx + 1}`}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  <div className={cn("grid grid-cols-1 gap-4 sm:grid-cols-2", step !== 1 && "hidden")}>
                    <div className="sm:col-span-2">
                      <ChoiceCards
                        id={id("category")}
                        legend="Position Category"
                        name={`category-${entry.key}`}
                        value={entry.category}
                        onChange={(v) => handleCategoryChange(entry.key, v)}
                        options={(Object.keys(CATEGORY_LABELS) as Category[]).map((cat) => ({ value: cat, label: CATEGORY_LABELS[cat] }))}
                        error={errors.category}
                        required
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={id("designation")}>Designation{required}</Label>
                      <Select
                        value={entry.designation}
                        onValueChange={(v) => handleDesignationChange(entry.key, v)}
                        disabled={!entry.category}
                      >
                        <SelectTrigger id={id("designation")} aria-required aria-describedby={describe("designation", !entry.category)} {...invalid("designation")}>
                          <SelectValue placeholder="Select designation" />
                        </SelectTrigger>
                        <SelectContent>
                          {roleOptions.map((role) => {
                            const cadreKey = designations.find((d) => d.name === role)?.cadre;
                            const cadreRow = requirement?.cadre.find((c) => c.key === cadreKey);
                            return (
                              <SelectItem key={role} value={role}>
                                <span className="flex items-center gap-2">
                                  {designationLabel(role)}
                                  {cadreRow && cadreRow.gap > 0 && (
                                    <span className="text-xs font-medium text-destructive">Short by {cadreRow.gap}</span>
                                  )}
                                  {cadreRow && cadreRow.gap === 0 && cadreRow.surplus === 0 && (
                                    <span className="text-xs text-primary">Met</span>
                                  )}
                                </span>
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                      {!entry.category && <p id={`${id("designation")}-hint`} className="text-xs text-muted-foreground">Select a position category first.</p>}
                      {fieldError("designation")}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={id("qualification")}>Required Qualification{required}</Label>
                      <Select
                        value={entry.qualification}
                        onValueChange={(v) => updateEntry(entry.key, { qualification: v, qualificationOther: "" })}
                      >
                        <SelectTrigger id={id("qualification")} aria-required aria-describedby={describe("qualification")} {...invalid("qualification")}>
                          <SelectValue placeholder="Select qualification" />
                        </SelectTrigger>
                        <SelectContent>
                          {QUALIFICATION_OPTIONS.map((q) => (
                            <SelectItem key={q} value={q}>{q}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {fieldError("qualification")}
                    </div>

                    {entry.qualification === "Others" && (
                      <div className="space-y-2 sm:col-span-2">
                        <Label htmlFor={id("qualificationOther")}>Specify Qualification{required}</Label>
                        <Input
                          id={id("qualificationOther")}
                          aria-required
                          aria-describedby={describe("qualificationOther")}
                          {...invalid("qualificationOther")}
                          value={entry.qualificationOther}
                          onChange={(e) => updateEntry(entry.key, { qualificationOther: e.target.value })}
                        />
                        {fieldError("qualificationOther")}
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label htmlFor={id("requiredCount")}>Current Hiring Requirement{required}</Label>
                      <Input
                        id={id("requiredCount")}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        aria-required
                        aria-describedby={describe("requiredCount", !!(cadre?.gap || cadre?.surplus))}
                        {...invalid("requiredCount")}
                        value={entry.requiredCount || ""}
                        onChange={(e) => updateEntry(entry.key, { requiredCount: Number(e.target.value) })}
                      />
                      {cadre?.gap ? (
                        <p id={`${id("requiredCount")}-hint`} className="text-xs text-muted-foreground">This cadre is short by {cadre.gap}.</p>
                      ) : cadre?.surplus ? (
                        <p id={`${id("requiredCount")}-hint`} className="text-xs text-muted-foreground">This cadre already has {cadre.surplus} extra. Check before submitting.</p>
                      ) : null}
                      {fieldError("requiredCount")}
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor={id("availableCount")}>Current Staff Available</Label>
                      <Input
                        id={id("availableCount")}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        aria-describedby={describe("availableCount")}
                        {...invalid("availableCount")}
                        value={entry.availableCount}
                        onChange={(e) => updateEntry(entry.key, { availableCount: Number(e.target.value) })}
                      />
                      {fieldError("availableCount")}
                    </div>

                  </div>
                  <div className={cn("space-y-4", step !== 2 && "hidden")}>
                    {([
                      ["justification", "Justification", "Why this vacancy is required."],
                      ["hodJustification", "HOD's Justification", "Your own reasoning, in your own words."],
                    ] as const).map(([field, label, hint]) => (
                      <div key={field} className="space-y-2">
                        <Label htmlFor={id(field)}>{label}{required}</Label>
                        <Textarea
                          id={id(field)}
                          rows={4}
                          aria-required
                          aria-describedby={describe(field, true)}
                          {...invalid(field)}
                          value={entry[field]}
                          onChange={(e) => updateEntry(entry.key, { [field]: e.target.value })}
                        />
                        <p id={`${id(field)}-hint`} className="text-xs text-muted-foreground">{hint} At least 10 characters.</p>
                        {fieldError(field)}
                      </div>
                    ))}

                  </div>
                </CardContent>
              </Card>
            );
          })}

          <Button type="button" variant="outline" className={cn("w-full", step !== 1 && "hidden")} onClick={addEntry}>
            <Plus className="mr-2 size-4" aria-hidden />
            Add Another Position
          </Button>

          {step === 3 && entries.map((entry) => (
            <Card key={entry.key}>
              <CardContent className="space-y-4 p-4 sm:p-6">
                <div>
                  <p className="text-sm font-semibold">{entry.requiredCount} × {designationLabel(entry.designation)}</p>
                  <p className="text-xs text-muted-foreground">
                    {hiringMode === "ONLINE" ? "Online" : "Offline"} · {entry.category && CATEGORY_LABELS[entry.category]} · {resolvedQualification(entry)} · {entry.availableCount} currently available
                  </p>
                </div>
                {([["Justification", entry.justification], ["HOD's Justification", entry.hodJustification]] as const).map(([label, text]) => (
                  <div key={label}>
                    <p className="text-xs text-muted-foreground">{label}</p>
                    <p className="whitespace-pre-wrap break-words text-sm">{text}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}

          <div className="sticky bottom-4 flex gap-2 rounded-xl border bg-background p-3 sm:justify-end">
            <Button type="button" variant="outline" className="flex-1 sm:flex-none" onClick={() => (step === 1 ? router.back() : goTo((step - 1) as Step))}>
              {step === 1 ? "Cancel" : "Back"}
            </Button>
            {/* Separate keys: a click on Next must not turn into a submit when the button changes. */}
            {step < 3 ? (
              <Button key="next" type="button" className="flex-1 sm:flex-none" onClick={() => goTo((step + 1) as Step)}>
                Next
              </Button>
            ) : (
              <Button key="submit" type="submit" className="flex-1 sm:flex-none" loading={isSubmitting}>
                {entries.length > 1 ? `Submit ${entries.length} Requests` : "Submit to Principal"}
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
