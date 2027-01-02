"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { PersonSearchSelect } from "@/components/shared/PersonSearchSelect";
import { toast } from "@/hooks/useToast";
import { formatDate } from "@/lib/utils";
import type { Book, BookReservation, StudentRecord } from "@/types";

type ReservationRow = BookReservation & Record<string, unknown>;

const STATUS_LABELS: Record<BookReservation["status"], string> = {
  WAITING: "Waiting",
  NOTIFIED: "Notified",
  CANCELLED: "Cancelled",
  FULFILLED: "Fulfilled",
};

export default function LibraryReservationsPage() {
  const [reservations, setReservations] = useState<ReservationRow[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [students, setStudents] = useState<(StudentRecord & { id: string })[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [selectedBookId, setSelectedBookId] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function loadAll() {
    setIsLoading(true);
    try {
      const [reservationsRes, booksRes, studentsRes] = await Promise.all([
        fetch("/api/college/library/reservations"),
        fetch("/api/college/library/books"),
        fetch("/api/college/students"),
      ]);
      const reservationsJson = (await reservationsRes.json()) as { reservations?: BookReservation[] };
      const booksJson = (await booksRes.json()) as { books?: Book[] };
      const studentsJson = (await studentsRes.json()) as { students?: (StudentRecord & { id: string })[] };
      setReservations((reservationsJson.reservations ?? []) as ReservationRow[]);
      setBooks(booksJson.books ?? []);
      setStudents(studentsJson.students ?? []);
    } catch {
      toast({ variant: "destructive", title: "Unable to load reservations" });
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const unavailableBooks = useMemo(() => books.filter((b) => b.availableCopies === 0), [books]);

  async function handleJoinQueue() {
    if (!selectedStudentId || !selectedBookId) {
      toast({ variant: "destructive", title: "Select a student and a book" });
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/college/library/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: selectedStudentId, bookId: selectedBookId }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to join queue" });
        return;
      }
      toast({ variant: "success", title: "Added to reservation queue" });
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

  const queuedOn = (r: ReservationRow) => {
    const t = r.queuedAt as unknown as { toDate?: () => Date } | string | undefined;
    const d = typeof t === "object" && typeof t?.toDate === "function" ? t.toDate() : t ? new Date(t as string) : null;
    return d && !Number.isNaN(d.getTime()) ? formatDate(d) : "";
  };
  const statusBadge = (r: ReservationRow) => (
    <Badge variant={r.status === "WAITING" ? "secondary" : r.status === "NOTIFIED" ? "default" : "outline"}>{STATUS_LABELS[r.status]}</Badge>
  );

  // On a phone the table is one column: the book, then the student, date and status under it.
  const columns: Column<ReservationRow>[] = [
    {
      key: "bookTitle",
      header: "Book",
      className: "whitespace-normal",
      render: (r) => (
        <div className="min-w-0 space-y-1 break-words">
          <p className="font-medium">{r.bookTitle}</p>
          <div className="space-y-1 text-xs text-muted-foreground md:hidden">
            <p>{r.studentName}</p>
            <p>Queued {queuedOn(r)}</p>
            <p>{statusBadge(r)}</p>
          </div>
        </div>
      ),
    },
    { key: "studentName", header: "Student", hideOnMobile: true, className: "whitespace-normal" },
    { key: "queuedAt", header: "Queued", hideOnMobile: true, render: queuedOn, csvValue: queuedOn },
    { key: "status", header: "Status", hideOnMobile: true, render: statusBadge },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reservation Queue"
        description="Students waiting for a book with no copy currently available."
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4 mr-2" />
            Add to Queue
          </Button>
        }
      />

      <DataTable
        data={reservations}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Search by book or student"
        searchKeys={["bookTitle", "studentName"]}
        keyExtractor={(r) => r.id}
        emptyTitle="No reservations"
        emptyDescription="When a book has no copies available, students can be queued here."
        paginate
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add to Reservation Queue</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="queue-student">Student</Label>
              <PersonSearchSelect id="queue-student" placeholder="Select a student" value={selectedStudentId} onValueChange={setSelectedStudentId}
                options={students.map((s) => ({ value: s.id, label: s.name, hint: s.rollNumber }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="queue-book">Book</Label>
              <Select value={selectedBookId} onValueChange={setSelectedBookId}>
                <SelectTrigger id="queue-book"><SelectValue placeholder="Select a book" /></SelectTrigger>
                <SelectContent>
                  {unavailableBooks.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {unavailableBooks.length === 0 && <p className="text-xs text-muted-foreground">Every book has a copy available.</p>}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleJoinQueue()} loading={isSaving}>Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
