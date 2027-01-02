"use client";

import React, { useEffect, useId, useMemo, useState } from "react";
import { Search, Download, Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn, exportToCSV } from "@/lib/utils";
import { EmptyState } from "./EmptyState";
import type { ArtName } from "./Illustration";
import { TableSkeleton } from "./SkeletonLoader";
import { Pagination } from "./Pagination";

const DEFAULT_PAGE_SIZE = 20;

export interface Column<T> {
  key: string;
  // Usually a plain string; a caller that needs interactive content up there
  // (e.g. a "select all" checkbox) can pass a ReactNode instead - rendered
  // exactly the same way, so every existing string-header column is unaffected.
  header: React.ReactNode;
  render?: (row: T) => React.ReactNode;
  className?: string;
  hideOnMobile?: boolean;
  // CSV export reads the raw row value by default (e.g. a boolean isActive
  // exports as "true"/"false") - set this to export a display-friendly string
  // instead (e.g. "Active"/"Inactive"), matching what `render` shows on screen.
  csvValue?: (row: T) => string;
  // For a display-only column with no corresponding row field (e.g. an
  // actions column of buttons/links) - without this, CSV export would emit
  // a spurious column with an empty header and empty cells in every row,
  // since there's no real value at row[col.key] to read.
  excludeFromCsv?: boolean;
}

interface DataTableProps<T extends Record<string, unknown>> {
  data: T[];
  columns: Column<T>[];
  isLoading?: boolean;
  searchPlaceholder?: string;
  searchKeys?: (keyof T)[];
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  /** An unDraw illustration for the empty table (and a "no matches" one while searching). */
  emptyArt?: ArtName;
  csvFilename?: string;
  /** Adds an "Export PDF" button; gets the searched rows as header + text cells (same values as the CSV). */
  onExportPdf?: (table: { headers: string[]; rows: string[][] }) => void | Promise<void>;
  filterComponent?: React.ReactNode;
  /** Render the filter control before the search box (default: after). */
  filterFirst?: boolean;
  onRowClick?: (row: T) => void;
  keyExtractor: (row: T) => string;
  // When set, rows are grouped under a header row per returned label (e.g.
  // department), sorted alphabetically - search/export still apply first.
  groupBy?: (row: T) => string;
  // Client-side pagination, ON by default (page size 20, same 10/20/30/50
  // choices as the shared Pagination component). Pass `paginate={false}` to
  // opt out - required with `groupBy`, which groups only the current page's
  // rows. Paginates AFTER search so typing in the search box still searches
  // the whole `data` array, not just the current page. The page bar is hidden
  // while everything fits in the smallest page size (10 rows).
  paginate?: boolean;
  defaultPageSize?: number;
}

export function DataTable<T extends Record<string, unknown>>({
  data,
  columns,
  isLoading,
  searchPlaceholder = "Search...",
  searchKeys = [],
  emptyTitle = "No records found",
  emptyDescription,
  emptyAction,
  emptyArt,
  csvFilename,
  onExportPdf,
  filterComponent,
  filterFirst = false,
  onRowClick,
  keyExtractor,
  groupBy,
  paginate = true,
  defaultPageSize,
}: DataTableProps<T>) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize ?? DEFAULT_PAGE_SIZE);

  // Debounce search input (150ms) so filter computation does not run on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 150);
    return () => clearTimeout(t);
  }, [search]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return data;
    return data.filter((row) =>
      searchKeys.some((key) => String(row[key] ?? "").toLowerCase().includes(q))
    );
  }, [data, debouncedSearch, searchKeys]);

  // Clamped rather than reset via an effect - if an external filter (e.g. the
  // host page's own Department/Course/Year selects) shrinks `data` while
  // sitting on a later page, this settles back to the last real page on the
  // very next render instead of showing a blank table.
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const effectivePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => (paginate ? filtered.slice((effectivePage - 1) * pageSize, effectivePage * pageSize) : filtered),
    [filtered, paginate, effectivePage, pageSize]
  );

  const groups = useMemo(
    () =>
      groupBy
        ? Object.entries(
            pageRows.reduce<Record<string, T[]>>((acc, row) => {
              const label = groupBy(row) || "—";
              (acc[label] ??= []).push(row);
              return acc;
            }, {})
          ).sort(([a], [b]) => a.localeCompare(b))
        : null,
    [pageRows, groupBy]
  );

  const handleExport = () => {
    if (!csvFilename) return;
    const exportColumns = columns.filter((c) => !c.excludeFromCsv);
    // Columns with a csvValue override get their display string baked into a
    // cloned row under the same key, so exportToCSV's plain row[key] read
    // picks up the formatted value instead of the raw field.
    const csvColumns = exportColumns.filter((c) => c.csvValue);
    const rows = csvColumns.length === 0
      ? filtered
      : filtered.map((row) => {
          const clone = { ...row };
          for (const c of csvColumns) (clone as Record<string, unknown>)[c.key] = c.csvValue!(row);
          return clone;
        });
    exportToCSV(
      rows,
      csvFilename,
      // A ReactNode header (e.g. a "select all" checkbox column) has no
      // sensible CSV text - falls back to the column key rather than
      // producing a blank header cell.
      exportColumns.map((c) => ({ key: c.key, header: typeof c.header === "string" ? c.header : c.key }))
    );
  };

  const handleExportPdf = () => {
    const cols = columns.filter((c) => !c.excludeFromCsv);
    void onExportPdf?.({
      headers: cols.map((c) => (typeof c.header === "string" ? c.header : c.key)),
      rows: filtered.map((row) => cols.map((c) => (c.csvValue ? c.csvValue(row) : String(row[c.key] ?? "")))),
    });
  };

  // A clickable row is not itself a button: it holds buttons and links of its own, and its cells would stop being
  // read as cells. Mouse and touch click anywhere on the row; keyboard and screen readers get a real button in the
  // first column shown at every width, whose click bubbles up to the row.
  const openColumnKey = (columns.find((c) => !c.hideOnMobile) ?? columns[0])?.key;
  const tableId = useId();

  // A table wider than its box can be scrolled from the keyboard; one that fits adds no tab stop.
  const [scrollBox, setScrollBox] = useState<HTMLDivElement | null>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    if (!scrollBox || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setScrolls(scrollBox.scrollWidth > scrollBox.clientWidth));
    observer.observe(scrollBox);
    if (scrollBox.firstElementChild) observer.observe(scrollBox.firstElementChild);
    return () => observer.disconnect();
  }, [scrollBox]);

  const renderRow = (row: T) => {
    const key = keyExtractor(row);
    const openCellId = `${tableId}${key.replace(/\s+/g, "-")}`;
    return (
      <tr
        key={key}
        onClick={() => onRowClick?.(row)}
        className={cn(
          "bg-background hover:bg-muted/30 transition-colors",
          onRowClick && "cursor-pointer has-[[data-row-open]:focus-visible]:outline-2 has-[[data-row-open]:focus-visible]:outline-primary has-[[data-row-open]:focus-visible]:-outline-offset-2"
        )}
      >
        {columns.map((col) => {
          const opensRow = !!onRowClick && col.key === openColumnKey;
          return (
            <td
              key={col.key}
              className={cn(
                "px-4 py-3 whitespace-nowrap",
                opensRow && "relative",
                col.hideOnMobile && "hidden md:table-cell",
                col.className
              )}
            >
              {opensRow && (
                <button type="button" data-row-open className="sr-only left-0 top-0" aria-describedby={openCellId}>
                  View Details
                </button>
              )}
              {/* Described by the cell's own content (the row's name); `contents` keeps the cell's layout as it was. */}
              {opensRow
                ? <div id={openCellId} className="contents">{col.render ? col.render(row) : String(row[col.key] ?? "-")}</div>
                : col.render ? col.render(row) : String(row[col.key] ?? "-")}
            </td>
          );
        })}
      </tr>
    );
  };

  if (isLoading) return <TableSkeleton rows={5} cols={columns.length} />;

  return (
    <div className="space-y-4">
      <div className={`flex flex-col gap-3 sm:flex-row sm:items-center ${filterFirst ? "" : "sm:justify-between"}`}>
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            value={search}
            onChange={(e) => { setSearch(e.target.value); if (paginate) setPage(1); }}
            className="pl-9"
            // A plain, un-hinted text input is exactly what a browser's
            // autofill heuristics latch onto (e.g. offering the logged-in
            // user's own saved email) - this table is used to search
            // *other* people's records, so autofill here is never correct.
            autoComplete="off"
          />
        </div>
        <div className={`flex items-center gap-2 ${filterFirst ? "sm:order-first" : ""}`}>
          {filterComponent && (
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 text-muted-foreground" />
              {filterComponent}
            </div>
          )}
          {csvFilename && (
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download className="h-4 w-4 mr-1" />
              Export CSV
            </Button>
          )}
          {onExportPdf && (
            <Button variant="outline" size="sm" onClick={handleExportPdf}>
              <Download className="h-4 w-4 mr-1" />
              Export PDF
            </Button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        // Rows that a search hid are not "nothing yet": say so and offer the way back.
        debouncedSearch.trim() && data.length > 0 ? (
          <EmptyState
            art={emptyArt ? "search" : undefined}
            title="No matches"
            description={`Nothing matches "${debouncedSearch.trim()}".`}
            action={<Button variant="outline" size="sm" onClick={() => { setSearch(""); setDebouncedSearch(""); }}>Clear Search</Button>}
          />
        ) : (
          <EmptyState
            art={emptyArt}
            title={emptyTitle}
            description={emptyDescription}
            action={emptyAction}
          />
        )
      ) : (
        <div className="rounded-lg border overflow-hidden">
          <div
            ref={setScrollBox}
            role={scrolls ? "group" : undefined}
            aria-label={scrolls ? "Scrollable Table" : undefined}
            tabIndex={scrolls ? 0 : undefined}
            className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2"
          >
            <table className="w-full text-sm">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      scope="col"
                      className={cn(
                        "px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap",
                        col.header === "" && "relative",
                        col.hideOnMobile && "hidden md:table-cell",
                        col.className
                      )}
                    >
                      {/* A column shown without a heading is still named for screen readers. */}
                      {col.header === "" ? <span className="sr-only">{col.key.charAt(0).toUpperCase() + col.key.slice(1)}</span> : col.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {groups
                  ? groups.map(([label, rows]) => (
                      <React.Fragment key={label}>
                        <tr className="bg-muted/30">
                          <td
                            colSpan={columns.length}
                            className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                          >
                            {label} · {rows.length}
                          </td>
                        </tr>
                        {rows.map((row) => renderRow(row))}
                      </React.Fragment>
                    ))
                  : pageRows.map((row) => renderRow(row))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {paginate && filtered.length > 10 && (
        <Pagination
          page={effectivePage}
          pageSize={pageSize}
          total={filtered.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
        />
      )}
    </div>
  );
}
