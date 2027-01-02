"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Pencil, Trash2, Upload } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { ErrorState } from "@/components/shared/ErrorState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import type { Book } from "@/types";

type BookRow = Book & Record<string, unknown>;

const EMPTY_FORM = { title: "", author: "", isbn: "", category: "", publisher: "", totalCopies: "1" };

// Open Library's public lookup - client-side convenience autofill only (not
// authoritative), so no server route is needed: the librarian still reviews
// every field before saving.
async function lookupIsbn(isbn: string): Promise<{ title?: string; author?: string; publisher?: string } | null> {
  try {
    const res = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`);
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, { title?: string; authors?: { name: string }[]; publishers?: { name: string }[] }>;
    const entry = data[`ISBN:${isbn}`];
    if (!entry) return null;
    return {
      title: entry.title,
      author: entry.authors?.map((a) => a.name).join(", "),
      publisher: entry.publishers?.map((p) => p.name).join(", "),
    };
  } catch {
    return null;
  }
}

export default function LibraryBooksPage() {
  const [books, setBooks] = useState<BookRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Book | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Book | null>(null);

  async function loadBooks() {
    setIsLoading(true);
    setFailed(false);
    try {
      const res = await fetch("/api/college/library/books");
      if (!res.ok) throw new Error("books");
      const json = (await res.json()) as { books?: Book[] };
      setBooks((json.books ?? []) as BookRow[]);
    } catch {
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    void loadBooks();
  }, []);

  function openAdd() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  }

  function openEdit(b: Book) {
    setEditing(b);
    setForm({
      title: b.title,
      author: b.author,
      isbn: b.isbn ?? "",
      category: b.category ?? "",
      publisher: b.publisher ?? "",
      totalCopies: String(b.totalCopies),
    });
    setDialogOpen(true);
  }

  async function handleIsbnBlur() {
    const isbn = form.isbn.trim();
    if (!isbn || form.title.trim()) return; // don't overwrite a title already typed
    const result = await lookupIsbn(isbn);
    if (result) {
      setForm((f) => ({
        ...f,
        title: result.title || f.title,
        author: result.author || f.author,
        publisher: result.publisher || f.publisher,
      }));
    }
  }

  async function handleSave() {
    if (!form.title.trim() || !form.author.trim()) {
      toast({ variant: "destructive", title: "Title and Author are required" });
      return;
    }
    setIsSaving(true);
    try {
      const url = editing ? `/api/college/library/books/${editing.id}` : "/api/college/library/books";
      const res = await fetch(url, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title.trim(),
          author: form.author.trim(),
          isbn: form.isbn.trim(),
          category: form.category.trim(),
          publisher: form.publisher.trim(),
          totalCopies: Number(form.totalCopies),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to save book" });
        return;
      }
      toast({ variant: "success", title: editing ? "Book updated" : "Book added" });
      setDialogOpen(false);
      void loadBooks();
    } catch {
      toast({ variant: "destructive", title: "Network error - try again" });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    try {
      const res = await fetch(`/api/college/library/books/${deleteTarget.id}`, { method: "DELETE" });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        toast({ variant: "destructive", title: json.error ?? "Unable to delete book" });
        return;
      }
      toast({ variant: "success", title: "Book removed" });
      setDeleteTarget(null);
      void loadBooks();
    } catch {
      toast({ variant: "destructive", title: "Network error - try again" });
    }
  }

  // On a phone the table keeps two columns: the book with its details under the title, and the actions.
  const dash = <span className="text-muted-foreground">-</span>;
  const copies = (b: BookRow) => (
    <Badge variant={b.availableCopies > 0 ? "secondary" : "destructive"}>
      {b.availableCopies} / {b.totalCopies}
    </Badge>
  );
  const columns: Column<BookRow>[] = [
    {
      key: "title",
      header: "Title",
      className: "whitespace-normal",
      render: (b) => (
        <div className="min-w-0 space-y-1 break-words">
          <p className="font-medium">{b.title}</p>
          <div className="space-y-1 text-xs text-muted-foreground md:hidden">
            <p>{b.author}</p>
            {(b.isbn || b.category) && <p>{[b.isbn, b.category].filter(Boolean).join(" · ")}</p>}
            <p>Available: {copies(b)}</p>
          </div>
        </div>
      ),
    },
    { key: "author", header: "Author", hideOnMobile: true, className: "whitespace-normal" },
    { key: "isbn", header: "ISBN", hideOnMobile: true, render: (b) => b.isbn || dash },
    { key: "category", header: "Category", hideOnMobile: true, render: (b) => b.category || dash },
    { key: "availableCopies", header: "Available", hideOnMobile: true, render: copies },
    {
      key: "actions",
      header: "Actions",
      excludeFromCsv: true,
      className: "w-px",
      render: (b) => (
        <div className="flex flex-col items-center gap-1 sm:flex-row sm:justify-end">
          <Button variant="ghost" size="icon" onClick={() => openEdit(b)} aria-label={`Edit ${b.title}`} title="Edit Book">
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setDeleteTarget(b)} aria-label={`Remove ${b.title}`} title="Remove Book" className="text-destructive hover:text-destructive">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Book Catalog"
        description="Manage the library's books and number of copies."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link href="/library/books/import">
                <Upload className="h-4 w-4 mr-2" />
                Import
              </Link>
            </Button>
            <Button onClick={openAdd}>
              <Plus className="h-4 w-4 mr-2" />
              Add Book
            </Button>
          </div>
        }
      />

      {failed && !isLoading ? <ErrorState title="Unable to load the books." onRetry={() => void loadBooks()} /> : (
      <DataTable
        data={books}
        columns={columns}
        isLoading={isLoading}
        searchPlaceholder="Search by title, author or ISBN"
        searchKeys={["title", "author", "isbn"]}
        keyExtractor={(b) => b.id}
        emptyArt="books"
        emptyTitle="No books yet"
        emptyDescription="Add a book, or import your catalog from a file."
        emptyAction={<Button onClick={openAdd}><Plus className="h-4 w-4" />Add Book</Button>}
        csvFilename="library-books"
        paginate
      />
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Book" : "Add Book"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="isbn">ISBN</Label>
              <Input id="isbn" value={form.isbn} onChange={(e) => setForm({ ...form, isbn: e.target.value })} onBlur={handleIsbnBlur} placeholder="Optional. Fills title and author." />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="title">Title *</Label>
              <Input id="title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="author">Author *</Label>
              <Input id="author" required value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="category">Category</Label>
                <Input id="category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="publisher">Publisher</Label>
                <Input id="publisher" value={form.publisher} onChange={(e) => setForm({ ...form, publisher: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="totalCopies">Total Copies</Label>
              <Input id="totalCopies" type="number" inputMode="numeric" min={1} value={form.totalCopies} onChange={(e) => setForm({ ...form, totalCopies: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => void handleSave()} loading={isSaving}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove this book?"
        description={`"${deleteTarget?.title}" will be permanently removed from the catalog.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
