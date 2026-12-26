"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Pencil,
  RotateCcw,
  Save,
  Send,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/shared/StatusBadge";
import {
  BudgetCategorySection,
  BudgetTotalsSummary,
  buildTemplateGroups,
  cleanStartedGroups,
  validateStartedGroups,
} from "@/components/shared/budget/BudgetCategorySection";
import { BudgetHistoryButton } from "@/components/shared/budget/BudgetTimelineDialog";
import { getBudgetTemplateForUnit } from "@/lib/budget/unitTemplates";
import { toast } from "@/hooks/useToast";
import { useAuth } from "@/hooks/useAuth";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import {
  budgetRequestTotal,
  sectionTotal,
  type BudgetCategoryGroup,
  type BudgetCycle,
  type BudgetRequest,
} from "@/types";

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground font-normal">{label}</Label>
      <p className="text-sm font-medium">{value || "—"}</p>
    </div>
  );
}

export default function PrincipalBudgetDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [request, setRequest] = useState<BudgetRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [mode, setMode] = useState<"idle" | "reject" | "return">("idle");
  const [remarks, setRemarks] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [editIncome, setEditIncome] = useState<BudgetCategoryGroup[]>([]);
  const [editNonRecurring, setEditNonRecurring] = useState<BudgetCategoryGroup[]>([]);
  const [editRecurring, setEditRecurring] = useState<BudgetCategoryGroup[]>([]);
  const [cycleOfficeShared, setCycleOfficeShared] = useState<boolean | null>(null);

  function load() {
    setIsLoading(true);
    fetch(`/api/college/budget-requests/${params.id}`)
      .then((r) => r.json() as Promise<{ request?: BudgetRequest; error?: string }>)
      .then(async (d) => {
        if (!d.request) throw new Error(d.error ?? "Not found");
        setRequest(d.request);
        if (d.request.budgetCycleId) {
          const cycRes = await fetch(`/api/college/budget-cycles/${encodeURIComponent(d.request.budgetCycleId)}`);
          if (cycRes.ok) {
            const cycData = (await cycRes.json()) as { cycle?: BudgetCycle };
            setCycleOfficeShared(cycData.cycle?.officeShared === true);
          } else {
            setCycleOfficeShared(null);
          }
        } else {
          setCycleOfficeShared(null);
        }
      })
      .catch(() => toast({ variant: "destructive", title: "Unable to load budget request" }))
      .finally(() => setIsLoading(false));
  }

  useEffect(() => { load(); }, [params.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function startEdit() {
    if (!request) return;
    const tpl = getBudgetTemplateForUnit(request.unitRole);
    setEditIncome(
      tpl.hasIncome
        ? buildTemplateGroups(tpl.incomeCategories, request.income, undefined, tpl.subCategories)
        : []
    );
    setEditNonRecurring(
      buildTemplateGroups(tpl.nonRecurringCategories, request.nonRecurring, undefined, tpl.subCategories)
    );
    setEditRecurring(
      buildTemplateGroups(tpl.recurringCategories, request.recurring, undefined, tpl.subCategories)
    );
    setIsEditing(true);
  }

  async function saveEdits() {
    if (!request) return;
    const tpl = getBudgetTemplateForUnit(request.unitRole);
    const cleanedIncome = tpl.hasIncome ? cleanStartedGroups(editIncome) : undefined;
    const cleanedNonRecurring = cleanStartedGroups(editNonRecurring);
    const cleanedRecurring = cleanStartedGroups(editRecurring);
    if (cleanedNonRecurring.length + cleanedRecurring.length === 0) {
      toast({ variant: "destructive", title: "Add at least one item before saving" });
      return;
    }
    const rowErr = validateStartedGroups([...(cleanedIncome ?? []), ...cleanedNonRecurring, ...cleanedRecurring]);
    if (rowErr) {
      toast({ variant: "destructive", title: rowErr });
      return;
    }

    setIsSaving(true);
    try {
      const res = await fetch(`/api/college/budget-requests/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "EDIT",
          ...(cleanedIncome !== undefined ? { income: cleanedIncome } : {}),
          nonRecurring: cleanedNonRecurring,
          recurring: cleanedRecurring,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to save changes");
      }
      toast({ variant: "success", title: "Budget items & amounts updated" });
      setIsEditing(false);
      load();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to save", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }

  async function act(action: "ACCEPT" | "REJECT" | "RETURN") {
    if ((action === "REJECT" || action === "RETURN") && !remarks.trim()) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/college/budget-requests/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, remarks: remarks.trim() || undefined }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to update budget request");
      }
      toast({
        variant: "success",
        title:
          action === "ACCEPT"
            ? "Budget accepted — ready to submit to Finance"
            : action === "REJECT"
              ? "Budget request rejected"
              : "Budget request returned to HOD",
      });
      setMode("idle");
      setRemarks("");
      load();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to update", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading) {
    return <div className="h-64 rounded-xl border bg-muted/30 animate-pulse" />;
  }
  if (!request) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => router.push("/principal/budget")}>
          <ArrowLeft className="h-4 w-4 mr-1" />
          Back to Budget
        </Button>
        <p className="text-sm text-muted-foreground">Budget request not found.</p>
      </div>
    );
  }

  const waitingForOfficeShare = !!request.budgetCycleId && cycleOfficeShared === false;
  const canReview =
    !request.isEmergency &&
    (request.status === "PENDING_PRINCIPAL_VERIFICATION" ||
      request.status === "RETURNED_TO_HOD" ||
      request.status === "PRINCIPAL_ACCEPTED");
  const canAccept =
    !request.isEmergency &&
    (request.status === "PENDING_PRINCIPAL_VERIFICATION" || request.status === "RETURNED_TO_HOD") &&
    !waitingForOfficeShare;
  const canReturn =
    !request.isEmergency &&
    (request.status === "PENDING_PRINCIPAL_VERIFICATION" || request.status === "PRINCIPAL_ACCEPTED");
  const canResubmit = request.isEmergency && request.status === "RETURNED_TO_PRINCIPAL" && request.hodUid === user?.uid;
  const lastReturn = [...(request.history ?? [])]
    .reverse()
    .find((h) => h.action === "RETURNED_TO_HOD");

  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={() => router.push("/principal/budget")}>
        <ArrowLeft className="h-4 w-4 mr-1" />
        Back to Budget
      </Button>

      <PageHeader
        title={request.title}
        description={`${request.department} — submitted ${formatDate(request.createdAt)}`}
        actions={
          <div className="flex items-center gap-2">
            <BudgetHistoryButton request={request} />
            <StatusBadge status={request.status} />
          </div>
        }
      />

      {request.status === "RETURNED_TO_HOD" && !request.isEmergency && (
        <Card className="border-orange-300 bg-orange-50/70">
          <CardContent className="p-4 flex items-start gap-3 text-sm text-orange-950">
            <AlertTriangle className="h-4 w-4 text-orange-600 mt-0.5 shrink-0" />
            <div className="space-y-1">
              <p className="font-semibold">
                Returned to HOD{lastReturn ? ` by ${lastReturn.byName} (${lastReturn.byRole})` : ""}
              </p>
              {lastReturn?.remarks && <p className="text-orange-900">{lastReturn.remarks}</p>}
              <p className="text-xs text-orange-800">
                HOD can edit &amp; resubmit this budget, or you can edit and accept it below if needed.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {request.status === "PRINCIPAL_ACCEPTED" && !request.isEmergency && (
        <Card className="border-emerald-300 bg-emerald-50/60">
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="flex items-center gap-2 text-emerald-950">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Accepted &amp; Staged:</strong> Go to the Budget overview page to submit all accepted departments to Finance together.
              </span>
            </div>
            <Button size="sm" onClick={() => router.push("/principal/budget")}>
              <Send className="h-3.5 w-3.5 mr-1.5" />
              Go to Submit to Finance
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Budget Information</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <ReadOnlyField label="Department" value={request.department} />
            <ReadOnlyField label="Academic Year" value={request.academicYear} />
            <ReadOnlyField label="Requested By" value={request.hodName} />
            <ReadOnlyField
              label="Date of Budget Request"
              value={request.requestDate ? formatDateTime(new Date(request.requestDate)) : ""}
            />
            {request.isEmergency && <ReadOnlyField label="Emergency Reason" value={request.emergencyReason ?? ""} />}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex flex-wrap items-center justify-between gap-2">
            <span>Item Details</span>
            <div className="flex items-center gap-3">
              <span className="text-sm font-semibold">
                {formatCurrency(
                  isEditing
                    ? budgetRequestTotal({ nonRecurring: editNonRecurring, recurring: editRecurring })
                    : budgetRequestTotal(request)
                )}
              </span>
              {canReview && !isEditing && (
                <Button type="button" size="sm" variant="outline" onClick={startEdit} disabled={isSaving}>
                  <Pencil className="h-3.5 w-3.5 mr-1" />
                  Edit Items
                </Button>
              )}
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {(() => {
            const tpl = getBudgetTemplateForUnit(request.unitRole);
            return isEditing ? (
              <>
                {tpl.hasIncome && (
                  <BudgetCategorySection
                    label="Income (Projected Revenue)"
                    categories={tpl.incomeCategories}
                    subCategoriesMap={tpl.subCategories}
                    groups={editIncome}
                    onChange={setEditIncome}
                    department={request.department}
                  />
                )}
                <BudgetCategorySection
                  label="Non Recurring"
                  categories={tpl.nonRecurringCategories}
                  subCategoriesMap={tpl.subCategories}
                  groups={editNonRecurring}
                  onChange={setEditNonRecurring}
                  department={request.department}
                  showPriority
                />
                <BudgetCategorySection
                  label="Recurring"
                  categories={tpl.recurringCategories}
                  subCategoriesMap={tpl.subCategories}
                  groups={editRecurring}
                  onChange={setEditRecurring}
                  department={request.department}
                  showPriority
                />
                <BudgetTotalsSummary
                  income={tpl.hasIncome ? editIncome : undefined}
                  isCollegeOffice={tpl.isCollegeOfficeTemplate}
                  nonRecurring={editNonRecurring}
                  recurring={editRecurring}
                />
                <div className="flex justify-end gap-2 pt-2 border-t">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setIsEditing(false)} disabled={isSaving}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" onClick={() => void saveEdits()} loading={isSaving}>
                    <Save className="h-3.5 w-3.5 mr-1" />
                    Save Changes
                  </Button>
                </div>
              </>
            ) : (
              <>
                {(tpl.hasIncome || (request.income ?? []).length > 0) && (
                  <BudgetCategorySection
                    label="Income (Projected Revenue)"
                    categories={tpl.incomeCategories}
                    subCategoriesMap={tpl.subCategories}
                    groups={request.income ?? []}
                    readOnly
                  />
                )}
                <BudgetCategorySection
                  label="Non Recurring"
                  categories={tpl.nonRecurringCategories}
                  subCategoriesMap={tpl.subCategories}
                  groups={request.nonRecurring}
                  readOnly
                  showPriority
                />
                <BudgetCategorySection
                  label="Recurring"
                  categories={tpl.recurringCategories}
                  subCategoriesMap={tpl.subCategories}
                  groups={request.recurring}
                  readOnly
                  showPriority
                />
                <BudgetTotalsSummary
                  income={request.income}
                  isCollegeOffice={tpl.isCollegeOfficeTemplate}
                  nonRecurring={request.nonRecurring}
                  recurring={request.recurring}
                />
              </>
            );
          })()}
        </CardContent>
      </Card>

      {request.reportFileUrl && (
        <Card className="border-emerald-300/60">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Finance Report</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <a
              href={request.reportFileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              <FileText className="h-4 w-4" />
              {request.reportFileName ?? "View Report"}
            </a>
            {(request.reportUploadedByName || request.reportUploadedAt) && (
              <p className="text-xs text-muted-foreground">
                Uploaded{request.reportUploadedByName ? ` by ${request.reportUploadedByName}` : ""}
                {request.reportUploadedAt ? ` on ${formatDate(request.reportUploadedAt)}` : ""}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {canReview && !isEditing && (
        <Card className="border-primary/30">
          <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">Review Budget Request</CardTitle>
            <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
              <span className="text-muted-foreground">
                Non Recurring: <strong className="text-foreground">{formatCurrency(sectionTotal(request.nonRecurring))}</strong>
              </span>
              <span className="text-muted-foreground">
                Recurring: <strong className="text-foreground">{formatCurrency(sectionTotal(request.recurring))}</strong>
              </span>
              <span className="rounded-md bg-primary/10 px-2.5 py-1 font-semibold text-primary">
                Grand Total: {formatCurrency(budgetRequestTotal(request))}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {waitingForOfficeShare && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <strong>Waiting for College Office:</strong> Accept unlocks once College Office finalizes Staff Salary Hike %, fills Income &amp; Office Budget, and shares this cycle with Principal / VP. You can still edit or return this submission if needed.
              </div>
            )}
            {mode === "idle" ? (
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <Button type="button" variant="destructive" onClick={() => setMode("reject")} disabled={isSaving}>
                  <XCircle className="h-4 w-4 mr-1" />
                  Reject
                </Button>
                {canReturn && (
                  <Button
                    type="button" variant="outline"
                    className="border-orange-300 text-orange-700 hover:bg-orange-50"
                    onClick={() => setMode("return")} disabled={isSaving}
                  >
                    <RotateCcw className="h-4 w-4 mr-1" />
                    Return to HOD
                  </Button>
                )}
                {canAccept && (
                  <Button type="button" onClick={() => void act("ACCEPT")} loading={isSaving}>
                    <CheckCircle2 className="h-4 w-4 mr-1" />
                    Accept Budget
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <Label className="text-sm font-medium">
                  Remarks for {mode === "reject" ? "rejection" : "returning to HOD"} <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Explain what needs to change or why this is rejected..."
                  rows={3}
                  disabled={isSaving}
                />
                <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                  <Button type="button" variant="ghost" onClick={() => { setMode("idle"); setRemarks(""); }} disabled={isSaving}>Cancel</Button>
                  <Button
                    type="button"
                    variant={mode === "reject" ? "destructive" : "default"}
                    onClick={() => void act(mode === "reject" ? "REJECT" : "RETURN")}
                    loading={isSaving}
                  >
                    Confirm {mode === "reject" ? "Rejection" : "Return"}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {canResubmit && (
        <Card>
          <CardContent className="pt-6">
            <Button onClick={() => router.push(`/principal/budget/${request.id}/edit`)}>
              <Pencil className="h-4 w-4 mr-1" />
              Edit &amp; Resubmit
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
