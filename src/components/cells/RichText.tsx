"use client";

import { useEffect, useRef, useState } from "react";
import { Bold, Italic, Link2, RemoveFormatting, Underline } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseRich, plainText, safeHref, sanitizeRich, type RichNode } from "@/lib/cells/richText";

// Formatted text of a registration form (bold, italic, underline, links, line breaks) and the small editor that makes it.
// Shown as React elements built from the allowed nodes only; no raw HTML is ever injected.

function nodes(list: RichNode[]): React.ReactNode[] {
  return list.map((n, i) => {
    if (n.t === "text") return n.v;
    if (n.t === "br") return <br key={i} />;
    const kids = nodes(n.children);
    if (n.tag === "b") return <strong key={i} className="font-semibold">{kids}</strong>;
    if (n.tag === "i") return <em key={i}>{kids}</em>;
    if (n.tag === "u") return <span key={i} className="underline">{kids}</span>;
    return n.href ? <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className="text-blue-600 underline underline-offset-2 hover:text-blue-700">{kids}</a> : <span key={i}>{kids}</span>;
  });
}

export function RichText({ html, className }: { html?: string; className?: string }) {
  if (!html) return null;
  return <span className={className}>{nodes(parseRich(html))}</span>;
}

const TOOLS = [
  { cmd: "bold", label: "Bold", Icon: Bold, hint: "Ctrl+B" },
  { cmd: "italic", label: "Italic", Icon: Italic, hint: "Ctrl+I" },
  { cmd: "underline", label: "Underline", Icon: Underline, hint: "Ctrl+U" },
] as const;

/**
 * A text box with the formatting bar of Google Forms: Bold, Italic, Underline, Link and Remove Formatting. The bar shows while the
 * box is being edited. The value is the sanitised markup of `lib/cells/richText`.
 */
export function RichTextField({ value, onChange, placeholder, ariaLabel, singleLine, autoFocus, className = "", toolbarClassName = "" }: {
  value: string; onChange: (html: string) => void; placeholder: string; ariaLabel: string; singleLine?: boolean; autoFocus?: boolean; className?: string; toolbarClassName?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const saved = useRef<Range | null>(null);
  const [focused, setFocused] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [linkError, setLinkError] = useState(false);

  // Write the value into the box only when it changed from outside; typing keeps the caret where it is.
  useEffect(() => {
    const el = box.current;
    if (el && value !== last.current) { el.innerHTML = value; last.current = value; }
  }, [value]);
  useEffect(() => { if (autoFocus) box.current?.focus(); }, [autoFocus]);

  const emit = () => {
    const el = box.current; if (!el) return;
    if (!(el.textContent ?? "").trim() && !el.querySelector("a")) el.innerHTML = "";
    const clean = sanitizeRich(el.innerHTML);
    last.current = clean;
    onChange(clean);
  };
  const run = (cmd: string, arg?: string) => { box.current?.focus(); document.execCommand(cmd, false, arg); emit(); };
  const removeFormatting = () => { box.current?.focus(); document.execCommand("removeFormat"); document.execCommand("unlink"); emit(); };
  const startLink = () => {
    const sel = window.getSelection();
    saved.current = sel && sel.rangeCount && box.current?.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    setLinkError(false); setLink("");
  };
  const applyLink = () => {
    const raw = (link ?? "").trim();
    const href = safeHref(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (!href) { setLinkError(true); return; }
    box.current?.focus();
    const sel = window.getSelection();
    if (saved.current && sel) { sel.removeAllRanges(); sel.addRange(saved.current); }
    if (sel && sel.isCollapsed) document.execCommand("insertHTML", false, `<a href="${href.replace(/"/g, "&quot;")}">${href.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a>`);
    else document.execCommand("createLink", false, href);
    setLink(null); emit();
  };

  const bar = focused || link !== null;
  return (
    <div onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { setFocused(false); setLink(null); } }}>
      <div ref={box} role="textbox" aria-multiline={!singleLine} aria-label={ariaLabel} contentEditable suppressContentEditableWarning spellCheck data-placeholder={placeholder}
        onInput={emit}
        onKeyDown={(e) => { if (singleLine && e.key === "Enter") e.preventDefault(); }}
        onPaste={(e) => { e.preventDefault(); const t = e.clipboardData.getData("text/plain"); document.execCommand("insertText", false, singleLine ? t.replace(/\s*\n+\s*/g, " ") : t); }}
        className={`min-h-9 whitespace-pre-wrap break-words outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)] [&_a]:text-blue-600 [&_a]:underline ${className}`} />
      {bar && (
        <div className={`mt-1.5 flex flex-wrap items-center gap-0.5 ${toolbarClassName}`} role="toolbar" aria-label="Text formatting" onMouseDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); }}>
          {TOOLS.map(({ cmd, label, Icon, hint }) => (
            <Button key={cmd} type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label={label} title={`${label} (${hint})`} onClick={() => run(cmd)}><Icon className="h-4 w-4" /></Button>
          ))}
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label="Insert link" title="Insert link" onClick={startLink}><Link2 className="h-4 w-4" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-label="Remove formatting" title="Remove formatting" onClick={removeFormatting}><RemoveFormatting className="h-4 w-4" /></Button>
          {link !== null && (
            <div className="ml-2 flex items-center gap-1.5">
              <Input autoFocus aria-label="Link address" aria-invalid={linkError} className="h-8 w-64" placeholder="Paste a link (https://...)" value={link} onChange={(e) => { setLink(e.target.value); setLinkError(false); }}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyLink(); } if (e.key === "Escape") setLink(null); }} />
              <Button type="button" size="sm" className="h-8" onClick={applyLink}>Apply</Button>
              {linkError && <span className="text-xs text-destructive">Enter a valid web address.</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export { plainText };
