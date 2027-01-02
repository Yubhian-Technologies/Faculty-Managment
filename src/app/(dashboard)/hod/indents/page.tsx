"use client";

import { useRaiserBase } from "@/hooks/useRaiserBase";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/EmptyState";
import { TableSkeleton } from "@/components/shared/SkeletonLoader";
import { toast } from "@/hooks/useToast";
import { type IndentRequest } from "@/types";
import { IndentForm } from "./IndentForm";
import { IndentRequestsTable } from "./IndentRequestsTable";

function isHodActionRequired(r: IndentRequest): boolean {
  if (r.status === "RETURNED_TO_HOD" || r.status === "NOT_SATISFIED" || r.status === "AWAITING_GRN") {
    return true;
  }
  if (
    r.requestType === "GOODS" &&
    (r.status === "GATE_PASS_ISSUED" ||
      r.status === "GOODS_RECEIVED" ||
      r.status === "GOODS_INSTALLED" ||
      r.status === "DEMO_COMPLETED")
  ) {
    return true;
  }
  if (r.requestType === "NON_GOODS" && r.status === "APPROVED") {
    return true;
  }
  return false;
}

export default function HodIndentsPage() {
  const base = useRaiserBase();
  const router = useRouter();
  const [requests, setRequests] = useState<IndentRequest[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingRequest, setEditingRequest] = useState<IndentRequest | null>(null);

  const fetchRequests = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/college/indent-requests");
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { requests: IndentRequest[] };
      setRequests(data.requests ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load indent requests" });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  const totalCount = requests.length;
  const actionCount = requests.filter(isHodActionRequired).length;
  const completedCount = requests.filter((r) => r.status === "COMPLETED").length;
  const rejectedCount = requests.filter(
    (r) =>
      r.status === "PRINCIPAL_REJECTED" ||
      r.status === "REJECTED_BY_PURCHASE" ||
      r.status === "REJECTED"
  ).length;
  const inProgressCount = totalCount - actionCount - completedCount - rejectedCount;

  if (showForm) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={editingRequest ? `Edit Indent: ${editingRequest.title}` : "Raise Indent"}
          description="Select a category, Goods or Non-Goods, and list the items you need. Indents go to Principal / VP for verification first."
          actions={
            <Button variant="outline" size="sm" onClick={() => { setShowForm(false); setEditingRequest(null); }}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Back to Indents
            </Button>
          }
        />
        <IndentForm
          editingRequest={editingRequest}
          onCancel={() => { setShowForm(false); setEditingRequest(null); }}
          onSaved={() => {
            setShowForm(false);
            setEditingRequest(null);
            void fetchRequests();
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={base === "/library" ? "Library Indents" : "Department Indents"}
        description="Raise Goods or Non-Goods indents and track verification, quotations, delivery, satisfaction, and GRN."
        actions={
          <div className="flex items-center gap-2">
            {base !== "/library" && (
              <Link href={`${base}/budget`}>
                <Button variant="outline" size="sm">
                  <ArrowLeft className="h-4 w-4 mr-1" /> Budget
                </Button>
              </Link>
            )}
            <Button size="sm" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4 mr-1" /> Raise Indent
            </Button>
          </div>
        }
      />

      {!isLoading && requests.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Action Needed by You</p>
              <p className="text-2xl font-semibold mt-1 text-orange-600">{actionCount}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">In Review / Processing</p>
              <p className="text-2xl font-semibold mt-1 text-blue-600">{inProgressCount}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Completed</p>
              <p className="text-2xl font-semibold mt-1 text-emerald-600">{completedCount}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Rejected</p>
              <p className="text-2xl font-semibold mt-1 text-red-600">{rejectedCount}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {isLoading ? (
        <TableSkeleton />
      ) : requests.length === 0 ? (
        <EmptyState
          title="No indents raised yet"
          description="Raise an indent whenever your department needs goods or services."
          art="indent"
          action={<Button onClick={() => setShowForm(true)}>Raise Indent</Button>}
        />
      ) : (
        <IndentRequestsTable
          requests={requests}
          isLoading={isLoading}
          onEditRequest={(req) => {
            setEditingRequest(req);
            setShowForm(true);
          }}
          onViewRequest={(req) => router.push(`${base}/indents/${req.id}`)}
        />
      )}
    </div>
  );
}
