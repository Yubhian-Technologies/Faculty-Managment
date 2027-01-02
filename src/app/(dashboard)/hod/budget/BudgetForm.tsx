"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { fetchWithSessionRefresh } from "@/lib/auth/refreshClientSession";
import {
  BudgetCategorySection,
  BudgetTotalsSummary,
  buildTemplateGroups,
  cleanStartedGroups,
  validateStartedGroups,
} from "@/components/shared/budget/BudgetCategorySection";
import {
  type BudgetCategoryGroup,
  type BudgetRequest,
  type BudgetSuggestions,
  type UserRole,
} from "@/types";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";

function nowForDateTimeInput(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toDateTimeLocalInput(value?: string): string {
  if (!value) return nowForDateTimeInput();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return nowForDateTimeInput();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function defaultAcademicYear(): string {
  const d = new Date();
  const startYear = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; // FY starts April
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

interface BudgetFormProps {
  editingRequest?: BudgetRequest | null;
  onCancel: () => void;
  onSaved: () => void;
  // The budget in-charge (a faculty member) enters and saves the items; only the HOD submits to the Principal.
  draftOnly?: boolean;
  // Set when an office/cell unit (Library, Exam Cell, Placement, R&D, College Office, PD, Hostel) uses this form.
  unitRole?: UserRole;
  // Optional cycle metadata when starting a cycle budget without an existing stub
  defaultBudgetCycleId?: string;
  defaultAcademicYear?: string;
  defaultTitle?: string;
  // When College Office edits another unit's/department's submitted budget
  mode?: "submit" | "edit";
}

export function BudgetForm({
  editingRequest,
  onCancel,
  onSaved,
  draftOnly = false,
  unitRole,
  defaultBudgetCycleId,
  defaultAcademicYear: propAcademicYear,
  defaultTitle,
  mode = "submit",
}: BudgetFormProps) {
  const { user } = useAuth();
  const effectiveUnitRole = unitRole ?? editingRequest?.unitRole;
  const template = getBudgetTemplateForUnit(effectiveUnitRole);
  const effectiveDepartment = editingRequest?.department || user?.department || "";
  const isResubmit = !!editingRequest && editingRequest.status !== "PENDING_SUBMISSION";
  const lastRemarks = [...(editingRequest?.history ?? [])].reverse().find((h) => h.remarks)?.remarks;
  const [academicYear, setAcademicYear] = useState(
    editingRequest?.academicYear ?? (propAcademicYear || defaultAcademicYear())
  );
  const [title, setTitle] = useState(editingRequest?.title ?? defaultTitle ?? "");
  const [requestDate, setRequestDate] = useState(() =>
    editingRequest ? toDateTimeLocalInput(editingRequest.requestDate) : nowForDateTimeInput(),
  );
  const [income, setIncome] = useState<BudgetCategoryGroup[]>(() =>
    template.hasIncome
      ? buildTemplateGroups(template.incomeCategories, editingRequest?.income, undefined, template.subCategories)
      : []
  );
  const [nonRecurring, setNonRecurring] = useState<BudgetCategoryGroup[]>(() =>
    buildTemplateGroups(template.nonRecurringCategories, editingRequest?.nonRecurring, undefined, template.subCategories)
  );
  // Staff Salaries (pay structures and headcounts) are the HOD's to enter; an in-charge neither sees nor edits them
  // (the server keeps whatever is stored for that category).
  const [recurring, setRecurring] = useState<BudgetCategoryGroup[]>(() =>
    buildTemplateGroups(
      template.recurringCategories,
      editingRequest?.recurring,
      draftOnly ? ["Staff Salaries"] : undefined,
      template.subCategories
    )
  );
  const [suggestions, setSuggestions] = useState<BudgetSuggestions | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (effectiveUnitRole) params.set("unitRole", effectiveUnitRole);
    if (academicYear.trim()) params.set("academicYear", academicYear.trim());
    const qs = params.toString() ? `?${params.toString()}` : "";
    const url = editingRequest?.id
      ? `/api/college/budget-requests/${encodeURIComponent(editingRequest.id)}/suggestions${qs}`
      : `/api/college/budget-requests/suggestions${qs}`;
    fetchWithSessionRefresh(url)
      .then((r) => (r.ok ? (r.json() as Promise<BudgetSuggestions>) : null))
      .then((d) => {
        if (cancelled || !d) return;
        setSuggestions(d);
        if (draftOnly || effectiveUnitRole || d.staffSalaries.length === 0) return;
        const consolidated = { ...d.staffSalaries[0], subCategory: "Staff Salaries", extras: { ...d.staffSalaries[0].extras } };
        setRecurring((prev) =>
          prev.map((g) => {
            if (g.category !== "FACULTY/STAFF DEVELOPMENT") return g;
            const otherSubItems = g.items.filter(
              (it) => (it.subCategory ?? g.subCategory) !== "Staff Salaries"
            );
            const existingStaff = g.items.filter(
              (it) => (it.subCategory ?? g.subCategory) === "Staff Salaries"
            );
            const hasManualSavedPrice =
              consolidated.extras.payBasis === "MANUAL" &&
              existingStaff.some((it) => it.extras?.consolidatedStaff === "1" && it.price > 0);
            if (hasManualSavedPrice) return g;
            return { ...g, items: [consolidated, ...otherSubItems] };
          })
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editingRequest?.id, draftOnly, effectiveUnitRole, academicYear]);

  function resetForm() {
    setAcademicYear(defaultAcademicYear());
    setTitle("");
    setRequestDate(nowForDateTimeInput());
    setIncome(template.hasIncome ? buildTemplateGroups(template.incomeCategories, undefined, undefined, template.subCategories) : []);
    setNonRecurring(buildTemplateGroups(template.nonRecurringCategories, undefined, undefined, template.subCategories));
    setRecurring(buildTemplateGroups(template.recurringCategories, undefined, draftOnly ? ["Staff Salaries"] : undefined, template.subCategories));
  }

  function handleCancel() {
    resetForm();
    onCancel();
  }

  // Saves the items without sending the budget to the Principal (HOD and in-charge). No required-field checks:
  // a draft can be partly filled; the HOD's Submit still checks everything.
  async function handleSaveDraft() {
    if (!editingRequest) return;
    const draftIncome = template.hasIncome ? cleanStartedGroups(income).filter((g) => g.category.trim()) : undefined;
    const draftNonRecurring = cleanStartedGroups(nonRecurring).filter((g) => g.category.trim());
    const draftRecurring = cleanStartedGroups(recurring).filter((g) => g.category.trim());
    setIsSaving(true);
    try {
      const res = await fetch(`/api/college/budget-requests/${editingRequest.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_DRAFT",
          ...(unitRole ? { unitRole } : {}),
          academicYear: academicYear.trim(),
          title: title.trim() || editingRequest.title,
          requestDate,
          ...(draftIncome !== undefined ? { income: draftIncome } : {}),
          nonRecurring: draftNonRecurring,
          recurring: draftRecurring,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to save the draft.");
      }
      toast({ variant: "success", title: "Draft saved." });
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to save the draft", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (draftOnly) return; // the in-charge never submits

    const cleanedIncome = template.hasIncome ? cleanStartedGroups(income) : undefined;
    const cleanedNonRecurring = cleanStartedGroups(nonRecurring);
    const cleanedRecurring = cleanStartedGroups(recurring);
    const totalItems = cleanedNonRecurring.length + cleanedRecurring.length;

    if (!academicYear.trim() || !title.trim() || !requestDate || totalItems === 0) {
      toast({ variant: "destructive", title: "Fill in all required fields", description: "Fill at least one item row under Non Recurring or Recurring." });
      return;
    }
    const rowErr = validateStartedGroups(
      [...(cleanedIncome ?? []), ...cleanedNonRecurring, ...cleanedRecurring],
      { requireManualDetails: true }
    );
    if (rowErr) {
      toast({ variant: "destructive", title: rowErr });
      return;
    }

    setIsSaving(true);
    try {
      const payload = {
        ...(mode === "edit" ? { action: "EDIT" as const } : {}),
        ...(unitRole ? { unitRole } : {}),
        ...(!editingRequest && defaultBudgetCycleId ? { budgetCycleId: defaultBudgetCycleId } : {}),
        academicYear: academicYear.trim(),
        title: title.trim(),
        requestDate,
        ...(cleanedIncome !== undefined ? { income: cleanedIncome } : {}),
        nonRecurring: cleanedNonRecurring,
        recurring: cleanedRecurring,
      };

      const res = editingRequest
        ? await fetch(`/api/college/budget-requests/${editingRequest.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/college/budget-requests", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to submit budget request");
      }

      toast({ variant: "success", title: isResubmit ? "Budget request resubmitted" : "Budget request submitted" });
      resetForm();
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to submit", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      {lastRemarks && (
        <div className="rounded-md border border-orange-300/60 bg-orange-50 p-3 text-sm">
          <p className="font-medium text-orange-800">Returned for correction</p>
          <p className="mt-1 text-orange-700">{lastRemarks}</p>
        </div>
      )}

      {draftOnly && (
        <div className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">
          You are the budget in-charge. Enter the items and save the draft; the HOD reviews and submits it. Staff Salaries are entered by the HOD.
        </div>
      )}

      {/* Section 1 - Budget Information */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Budget Information</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label>Budget Title <span className="text-destructive">*</span></Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Department budget proposal"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Academic Year <span className="text-destructive">*</span></Label>
              <Input
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                placeholder="2026-27"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="budget-request-date">Date of Budget Request <span className="text-destructive">*</span></Label>
              <Input
                id="budget-request-date"
                type="datetime-local"
                value={requestDate}
                onChange={(e) => setRequestDate(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {!effectiveUnitRole && suggestions && suggestions.hikePercent !== undefined && suggestions.hikePercent !== 0 && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs text-emerald-900">
          <strong>College Office Salary Hike Applied:</strong>{" "}
          {suggestions.hikePercent > 0 ? `+${suggestions.hikePercent}%` : `${suggestions.hikePercent}%`} hike configured by College Office is automatically applied to Department Staff Salaries (read-only).
        </div>
      )}

      {/* Section 1.5 - Income (College Office only) */}
      {template.hasIncome && (
        <Card>
          <CardContent className="pt-6">
            <BudgetCategorySection
              label="Income (Projected Revenue)"
              categories={template.incomeCategories}
              subCategoriesMap={template.subCategories}
              groups={income}
              onChange={setIncome}
              department={effectiveDepartment}
              suggestions={suggestions}
            />
          </CardContent>
        </Card>
      )}

      {/* Section 2 - Non Recurring */}
      <Card>
        <CardContent className="pt-6">
          <BudgetCategorySection
            label="Non Recurring"
            categories={template.nonRecurringCategories}
            subCategoriesMap={template.subCategories}
            groups={nonRecurring}
            onChange={setNonRecurring}
            department={effectiveDepartment}
            suggestions={suggestions}
            showPriority
          />
        </CardContent>
      </Card>

      {/* Section 3 - Recurring */}
      <Card>
        <CardContent className="pt-6">
          <BudgetCategorySection
            label="Recurring"
            categories={template.recurringCategories}
            subCategoriesMap={template.subCategories}
            groups={recurring}
            onChange={setRecurring}
            department={effectiveDepartment}
            suggestions={suggestions}
            showPriority
            hiddenSubCategories={draftOnly ? ["Staff Salaries"] : undefined}
          />
        </CardContent>
      </Card>

      {/* Budget Grand Total Summary before Submit */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Budget Summary</CardTitle>
        </CardHeader>
        <CardContent>
          <BudgetTotalsSummary
            income={template.hasIncome ? income : undefined}
            isCollegeOffice={template.isCollegeOfficeTemplate}
            nonRecurring={nonRecurring}
            recurring={recurring}
          />
        </CardContent>
      </Card>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end md:sticky md:bottom-4 bg-background/80 backdrop-blur py-3 -mx-4 px-4 sm:-mx-6 sm:px-6 border-t">
        <Button type="button" variant="outline" onClick={handleCancel} disabled={isSaving}>
          Cancel
        </Button>
        {editingRequest && (
          <Button type="button" variant={draftOnly ? "default" : "outline"} onClick={() => void handleSaveDraft()} loading={isSaving}>
            Save Draft
          </Button>
        )}
        {!draftOnly && (
          <Button type="submit" loading={isSaving}>
            {isResubmit ? "Resubmit Budget Request" : "Submit Budget Request"}
          </Button>
        )}
      </div>
    </form>
  );
}
