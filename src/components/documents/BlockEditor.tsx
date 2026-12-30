"use client";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bold, GripVertical, Heading as HeadingIcon, Image as ImageIcon, List, Pilcrow, Plus, Table as TableIcon, Trash2, Underline } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import type { DocumentBlock } from "@/types/officialDocument";
import { MAX_BLOCKS, MAX_TABLE_COLS, MAX_TABLE_ROWS } from "@/lib/officialDocuments/rules";
import { newBlock } from "./client";

const ADD: { type: DocumentBlock["type"]; label: string; icon: typeof Plus }[] = [
  { type: "paragraph", label: "Paragraph", icon: Pilcrow },
  { type: "heading", label: "Heading", icon: HeadingIcon },
  { type: "bullets", label: "Bullet List", icon: List },
  { type: "table", label: "Table", icon: TableIcon },
  { type: "image", label: "Image", icon: ImageIcon },
];
const TYPE_LABEL: Record<DocumentBlock["type"], string> = { paragraph: "Paragraph", heading: "Heading", bullets: "List", table: "Table", image: "Image" };

export function BlockEditor({ blocks, onChange }: { blocks: DocumentBlock[]; onChange: (b: DocumentBlock[]) => void }) {
  const dragFrom = useRef<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const set = (i: number, b: DocumentBlock) => onChange(blocks.map((x, k) => (k === i ? b : x)));
  const remove = (i: number) => onChange(blocks.filter((_, k) => k !== i));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= blocks.length || from === to) return;
    const next = [...blocks];
    const [b] = next.splice(from, 1);
    next.splice(to, 0, b);
    onChange(next);
  };
  const add = (type: DocumentBlock["type"], at?: number) => {
    if (blocks.length >= MAX_BLOCKS) { toast({ variant: "destructive", title: `A document can have at most ${MAX_BLOCKS} sections.` }); return; }
    const next = [...blocks];
    next.splice(at ?? next.length, 0, newBlock(type));
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {blocks.map((b, i) => (
        <div
          key={b.id}
          draggable
          onDragStart={() => { dragFrom.current = i; }}
          onDragOver={(e) => { e.preventDefault(); setOver(i); }}
          onDragEnd={() => { dragFrom.current = null; setOver(null); }}
          onDrop={() => { if (dragFrom.current !== null) move(dragFrom.current, i); dragFrom.current = null; setOver(null); }}
          className={`rounded-md border bg-card p-3 ${over === i ? "border-primary" : ""}`}
        >
          <div className="mb-2 flex items-center gap-2">
            <GripVertical className="h-4 w-4 cursor-grab text-muted-foreground" aria-label="Drag to reorder" />
            <span className="text-xs font-medium text-muted-foreground">{i + 1}. {TYPE_LABEL[b.type]}</span>
            <div className="ml-auto flex gap-1">
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Move up"><ArrowUp className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={i === blocks.length - 1} onClick={() => move(i, i + 1)} aria-label="Move down"><ArrowDown className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => remove(i)} aria-label="Delete section"><Trash2 className="h-4 w-4" /></Button>
            </div>
          </div>
          {b.type === "image" ? <BlockBody block={b} onChange={(nb) => set(i, nb)} /> : (
            <FormatScope><BlockBody block={b} onChange={(nb) => set(i, nb)} /></FormatScope>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed p-3">
        <span className="text-sm text-muted-foreground">Add a section:</span>
        {ADD.map((a) => (
          <Button key={a.type} type="button" variant="outline" size="sm" onClick={() => add(a.type)}><a.icon className="mr-1.5 h-4 w-4" />{a.label}</Button>
        ))}
      </div>
    </div>
  );
}

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Wraps (or unwraps) the selected text of a field in a mark: ** for bold, __ for underline. */
function applyMark(el: Field, mark: string) {
  const s = el.selectionStart ?? 0;
  const e = el.selectionEnd ?? 0;
  const v = el.value;
  const sel = v.slice(s, e);
  if (!sel) { toast({ title: "Select the text first, then press Bold or Underline." }); return; }
  const m = mark.length;
  let next: string; let ns = s; let ne = e;
  if (sel.length >= m * 2 && sel.startsWith(mark) && sel.endsWith(mark)) {
    next = v.slice(0, s) + sel.slice(m, -m) + v.slice(e); ne = e - m * 2;
  } else if (v.slice(s - m, s) === mark && v.slice(e, e + m) === mark) {
    next = v.slice(0, s - m) + sel + v.slice(e + m); ns = s - m; ne = e - m;
  } else {
    next = v.slice(0, s) + mark + sel + mark + v.slice(e); ns = s + m; ne = e + m;
  }
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, next);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  requestAnimationFrame(() => { el.focus(); el.setSelectionRange(ns, ne); });
}

/** Bold / Underline buttons that act on whichever text box of this section was used last (Ctrl+B / Ctrl+U too). */
function FormatScope({ children }: { children: React.ReactNode }) {
  const last = useRef<Field | null>(null);
  const isField = (t: EventTarget | null): t is Field => t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type === "text");
  const run = (mark: string) => {
    if (!last.current || !last.current.isConnected) { toast({ title: "Click in the text first, select the words, then press Bold or Underline." }); return; }
    applyMark(last.current, mark);
  };
  return (
    <div
      onFocusCapture={(e) => { if (isField(e.target)) last.current = e.target; }}
      onKeyDownCapture={(e) => {
        if (!(e.ctrlKey || e.metaKey) || !isField(e.target)) return;
        const k = e.key.toLowerCase();
        if (k === "b" || k === "u") { e.preventDefault(); last.current = e.target; run(k === "b" ? "**" : "__"); }
      }}
      className="space-y-2"
    >
      <div className="flex items-center gap-2">
        <div className="inline-flex overflow-hidden rounded-md border bg-muted/40">
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run("**")} className="flex h-7 w-8 items-center justify-center hover:bg-background" title="Bold (Ctrl+B)" aria-label="Bold"><Bold className="h-3.5 w-3.5" /></button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => run("__")} className="flex h-7 w-8 items-center justify-center border-l hover:bg-background" title="Underline (Ctrl+U)" aria-label="Underline"><Underline className="h-3.5 w-3.5" /></button>
        </div>
        <span className="text-xs text-muted-foreground">Select words, then press Bold or Underline. They show as **bold** and __underline__ here and print formatted.</span>
      </div>
      {children}
    </div>
  );
}

function BlockBody({ block, onChange }: { block: DocumentBlock; onChange: (b: DocumentBlock) => void }) {
  switch (block.type) {
    case "paragraph":
      return (
        <div className="space-y-2">
          <select className="rounded-md border bg-background px-2 py-1 text-sm" aria-label="Alignment" value={block.align ?? "justify"} onChange={(e) => onChange({ ...block, align: e.target.value === "justify" ? undefined : (e.target.value as "left" | "center") })}>
            <option value="justify">Justified</option><option value="left">Left</option><option value="center">Centre</option>
          </select>
          <Textarea rows={4} value={block.text} onChange={(e) => onChange({ ...block, text: e.target.value })} placeholder="Write the paragraph" />
        </div>
      );
    case "heading":
      return (
        <div className="flex gap-2">
          <Input value={block.text} onChange={(e) => onChange({ ...block, text: e.target.value })} placeholder="Heading text" />
          <select className="rounded-md border bg-background px-2 text-sm" value={block.level} onChange={(e) => onChange({ ...block, level: Number(e.target.value) as 1 | 2 | 3 })}>
            <option value={1}>Large</option><option value={2}>Medium</option><option value={3}>Small</option>
          </select>
          <select className="rounded-md border bg-background px-2 text-sm" aria-label="Alignment" value={block.align === "center" ? "center" : "left"} onChange={(e) => onChange({ ...block, align: e.target.value === "center" ? "center" : "left" })}>
            <option value="left">Left</option><option value="center">Centre</option>
          </select>
        </div>
      );
    case "bullets":
      return (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={block.ordered === true} onChange={(e) => onChange({ ...block, ordered: e.target.checked })} />Numbered list</label>
          {block.items.map((it, k) => (
            <div key={k} className="flex gap-2">
              <Input value={it} onChange={(e) => onChange({ ...block, items: block.items.map((x, j) => (j === k ? e.target.value : x)) })} placeholder={`Item ${k + 1}`} />
              <Button type="button" variant="ghost" size="icon" disabled={block.items.length === 1} onClick={() => onChange({ ...block, items: block.items.filter((_, j) => j !== k) })} aria-label="Remove item"><Trash2 className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...block, items: [...block.items, ""] })}><Plus className="mr-1 h-4 w-4" />Add Item</Button>
        </div>
      );
    case "table":
      return <TableEditor block={block} onChange={onChange} />;
    case "image":
      return <ImageEditor block={block} onChange={onChange} />;
  }
}

function TableEditor({ block, onChange }: { block: Extract<DocumentBlock, { type: "table" }>; onChange: (b: DocumentBlock) => void }) {
  const rows = block.rows;
  const cols = rows[0]?.length ?? 0;
  const setCell = (r: number, c: number, v: string) => onChange({ ...block, rows: rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const addRow = () => { if (rows.length >= MAX_TABLE_ROWS) return; onChange({ ...block, rows: [...rows, Array(cols || 1).fill("")] }); };
  const addCol = () => { if (cols >= MAX_TABLE_COLS) return; onChange({ ...block, rows: (rows.length ? rows : [[]]).map((r) => [...r, ""]) }); };
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={block.headerRow} onChange={(e) => onChange({ ...block, headerRow: e.target.checked })} />First row is the heading</label>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="border p-0.5"><Input className={`h-8 ${block.headerRow && r === 0 ? "font-semibold" : ""}`} value={cell} onChange={(e) => setCell(r, c, e.target.value)} /></td>
                ))}
                <td className="w-8 pl-1"><Button type="button" variant="ghost" size="icon" className="h-7 w-7" disabled={rows.length <= 1} onClick={() => onChange({ ...block, rows: rows.filter((_, i) => i !== r) })} aria-label="Remove row"><Trash2 className="h-3.5 w-3.5" /></Button></td>
              </tr>
            ))}
            <tr>
              {Array.from({ length: cols }, (_, c) => (
                <td key={c} className="p-0.5 text-center"><Button type="button" variant="ghost" size="sm" className="h-7 text-xs text-destructive" disabled={cols <= 1} onClick={() => onChange({ ...block, rows: rows.map((row) => row.filter((_, j) => j !== c)) })}>Remove Column</Button></td>
              ))}
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={addRow} disabled={rows.length >= MAX_TABLE_ROWS}><Plus className="mr-1 h-4 w-4" />Add Row</Button>
        <Button type="button" variant="outline" size="sm" onClick={addCol} disabled={cols >= MAX_TABLE_COLS}><Plus className="mr-1 h-4 w-4" />Add Column</Button>
      </div>
    </div>
  );
}

function ImageEditor({ block, onChange }: { block: Extract<DocumentBlock, { type: "image" }>; onChange: (b: DocumentBlock) => void }) {
  const [busy, setBusy] = useState(false);
  async function upload(file: File) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/document-image", { method: "POST", body: fd });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error ?? "Unable to upload the image. Try again.");
      onChange({ ...block, url: json.url });
    } catch (e) {
      toast({ variant: "destructive", title: e instanceof Error ? e.message : "Unable to upload the image. Try again." });
    } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2">
      {block.url ? <img src={block.url} alt="" className="max-h-48 rounded border" /> : null}
      <Input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
      <div className="grid gap-2 sm:grid-cols-2">
        <div><Label>Caption (optional)</Label><Input value={block.caption ?? ""} onChange={(e) => onChange({ ...block, caption: e.target.value })} /></div>
        <div><Label>Width ({block.widthPercent}%)</Label><input type="range" min={10} max={100} step={5} className="w-full" value={block.widthPercent} onChange={(e) => onChange({ ...block, widthPercent: Number(e.target.value) })} /></div>
      </div>
    </div>
  );
}
