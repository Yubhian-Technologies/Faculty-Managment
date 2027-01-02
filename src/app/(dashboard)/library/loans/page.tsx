"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, RotateCw, Undo2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { ErrorState } from "@/components/shared/ErrorState";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import { daysOverdue, isOverdue } from "@/lib/library/fine";
import type { Book, BookLoan, StudentRecord } from "@/types";

type LoanRow = BookLoan & Record<string, unknown>;

function toDate(v: unknown): Date {
  const t = v as { toDate?: () => Date };
  return typeof t?.toDate === "function" ? t.toDate() : new Date(v as string);
}

export default function LibraryLoansPage() {
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [students, setStudents] = useState<(StudentRecord & { id: string })[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [view, setView] = useState<"out" | "overdue" | "returned">("out");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [selectedBookId, setSelectedBookId] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function loadAll() {
    setIsLoading(true);
    setFailed(false);
    try {
      const [loansRes, booksRes, studentsRes] = await Promise.all([
        fetch("/api/college/library/loans"),
        fetch("/api/college/library/books"),
        fetch("/api/college/students"),
      ]);
      if (!loansRes.ok || !booksRes.ok) throw new Error("loans");
      const loansJson = (await loansRes.json()) as { loans?: BookLoan[] };
      const booksJson = (await booksRes.json()) as { books?: Book[] };
      const studentsJson = (await studentsRes.json()) as { students?: (StudentRecord & { id: string })[] };
      setLoans((loansJson.loans ?? []) as LoanRow[]);
      setBooks(booksJson.books ?? []);
      setStudents(studentsJson.students ?? []);
    } catch {
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const borrowableBooks = useMemo(() => books.filter((b) => b.availableCopies > 0), [books]);
  const out = loans.filter((l) => l.status !== "RETURNED");
  const lists = { out, overdue: out.filter((l) => isOverdue(toDate(l.dueAt))), returned: loans.filter((l) => l.status === "RETURNED") };
  const empty = {
    out: ["No books are on loan", "Issue a book to a student and it shows here until it comes back."],
    overdue: ["Nothing is overdue", "Every book on loan is still within its due date."],
    returned: ["No returns yet", "Books appear here after they are returned."],
  }[view];

  async function handleBorrow() {
    if (!selectedStudentId || !selectedBookId) {
      toast({ variant: "destructive", title: "Select a student and a book" });
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/college/library/loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: selectedStudentId, bookId: selectedBookId }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; code?: string };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to record loan" });
        return;
      }
      toast({ variant: "success", title: "Book issued" });
      setDialogOpen(false);
      setSelectedStudentId("");
      setSelectedBookId("");
      void loadAll();
    } catch {
      toast({ variant: "destructive", title: "Network error - try again" });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleReturn(loan: LoanRow) {
    try {
      const res = await fetch(`/api/college/library/loans/${loan.id}/return`, { method: "PATCH" });
      const json = (await res.json()) as { ok?: boolean; error?: string; fineAmount?: number };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to return book" });
        return;
      }
      toast({
        variant: "success",
        title: "Book returned",
        description: json.fineAmount ? `Overdue fine: ₹${json.fineAmount}` : undefined,
      });
      void loadAll();
    } catch {
      toast({ variant: "destructive", title: "Network error - try again" });
    }
  }

  async function handleRenew(loan: LoanRow) {
    try {
      const res = await fetch(`/api/college/library/loans/${loan.id}/renew`, { method: "PATCH" });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to renew loan" });
        return;
      }
      toast({ variant: "success", title: "Loan renewed" });
      void loadAll();
    } catch {
      toast({ variant: "destructive", title: "Network error - try again" });
    }
  }

  function statusBadge(l: LoanRow) {
    if (l.status === "RETURNED") return <Badge variant="secondary">Returned</Badge>;
    const due = toDate(l.dueAt);
    if (!isOverdue(due)) return <Badge variant="default">Active</Badge>;
    const days = daysOverdue(due);
    return <Badge variant="destructive">{days} {days === 1 ? "day" : "days"} overdue</Badge>;
  }

  // On a phone the table keeps two columns: the loan with its details under the book, and the actions.
  const columns: Column<LoanRow>[] = [
    {
      key: "bookTitle",
      header: "Book",
      className: "whitespace-normal",
      render: (l) => (
        <div className="min-w-0 space-y-1 break-words">
          <p className="font-medium">{l.bookTitle}</p>
          <div className="space-y-1 text-xs text-muted-foreground md:hidden">
            <p>{l.studentName} ({l.studentRollNumber})</p>
            <p>Due {formatDate(toDate(l.dueAt))}</p>
            <p>{statusBadge(l)}</p>
          </div>
        </div>
      ),
    },
    { key: "studentName", header: "Student", hideOnMobile: true, className: "whitespace-normal", render: (l) => `${l.studentName} (${l.studentRollNumber})` },
    { key: "dueAt", header: "Due", hideOnMobile: true, render: (l) => formatDate(toDate(l.dueAt)), csvValue: (l) => formatDate(toDate(l.dueAt)) },
    { key: "status", header: "Status", hideOnMobile: true, render: statusBadge },
    {
      key: "actions",
      header: "Actions",
      excludeFromCsv: true,
      className: "w-px",
      render: (l) =>
        l.status === "RETURNED" ? null : (
          <div className="flex flex-col items-center gap-1 sm:flex-row sm:justify-end">
            <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => void handleRenew(l)} aria-label={`Renew ${l.bookTitle} for ${l.studentName}`}>
              <RotateCw className="h-4 w-4" />Renew
            </Button>
            <Button variant="outline" size="sm" className="whitespace-nowrap" onClick={() => void handleReturn(l)} aria-label={`Return ${l.bookTitle} from ${l.studentName}`}>
              <Undo2 className="h-4 w-4" />Return
            </Button>
          </div>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Book Loans"
        description="Issue, renew and return books."
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            Issue Book
          </Button>
        }
      />

      {failed && !isLoading ? <ErrorState title="Unable to load the loans." onRetry={() => void loadAll()} /> : (
      <>
      <SegmentedTabs value={view} onChange={(k) => setView(k as typeof view)} options={[
        { key: "out", label: `On Loan (${lists.out.length})` },
        { key: "overdue", label: `Overdue (${lists.overdue.length})` },
        { key: "returned", label: `Returned (${lists.returned.length})` },
      ]} />
      <DataTable
        data={lists[view]}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Search by book or student"
        searchKeys={["bookTitle", "studentName", "studentRollNumber"]}
        keyExtractor={(l) => l.id}
        emptyArt={view === "overdue" ? "done" : "loans"}
        emptyTitle={empty[0]}
        emptyDescription={empty[1]}
        csvFilename="library-loans"
        paginate
      />
      </>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Issue Book</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="loan-student">Student</Label>
              <PersonSearchSelect id="loan-student" placeholder="Select a student" value={selectedStudentId} onValueChange={setSelectedStudentId}
                options={students.map((s) => ({ value: s.id, label: s.name, hint: s.rollNumber }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="loan-book">Book</Label>
              <Select value={selectedBookId} onValueChange={setSelectedBookId}>
                <SelectTrigger id="loan-book"><SelectValue placeholder="Select a book" /></SelectTrigger>
                <SelectContent>
                  {borrowableBooks.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.title} ({b.availableCopies} available)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {borrowableBooks.length === 0 && (
                <p className="text-xs text-muted-foreground">No book has a copy available. Use the Reservations page to add a student to the queue.</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleBorrow()} loading={isSaving}>Issue</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
