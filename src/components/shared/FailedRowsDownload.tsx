"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { failedRowsCsv, type FailedImportRow } from "@/lib/import/chunkedImport";

// "Download Failed Rows" for an import result, so a big import's problems can be fixed in a spreadsheet and the
// file re-imported (see failedRowsCsv for what `columns` adds).
export function FailedRowsDownload({ failed, filename = "failed-rows", columns }: {
  failed: FailedImportRow[];
  filename?: string;
  columns?: { key: string; label: string }[];
}) {
  if (failed.length === 0) return null;
  const download = () => {
    const blob = new Blob(["﻿" + failedRowsCsv(failed, columns)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filename}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Button type="button" variant="outline" size="sm" onClick={download}>
      <Download className="h-3.5 w-3.5 mr-1.5" />
      Download Failed Rows
    </Button>
  );
}
