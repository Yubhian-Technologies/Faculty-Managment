// Converts a print-ready HTML document (as produced by src/lib/pdf/*Template.ts)
// into a real, multi-page A4 PDF entirely in the browser - no headless-Chrome
// dependency on the server (see AGENTS.md's PDF generation notes: puppeteer is
// deliberately not a server dependency here so this works on any serverless host).
//
// html2canvas/jsPDF paginate by raw pixel height, which would happily slice a
// canvas mid-table-row or mid-bullet. To avoid that, every element the template
// already marks with a `break-inside: avoid-page` / `break-after: avoid-page`
// CSS hint (entries, bullet lines, table rows, fact-grid items, section titles)
// is treated as atomic: a page break is pushed up to just before any such
// element that would otherwise straddle it.
import jsPDF from "jspdf";
import html2canvas from "html2canvas";

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const RENDER_SCALE = 2; // canvas px per CSS px - crisp text at print resolution

// .doc-link must stay atomic too: a page break landing inside it would visually
// split "View Certificate ↗" across two pages, and - worse - extractLinkAnnotations
// assigns the whole <a>'s bounding rect to a single page, so a straddling link
// gets a corrupted (out-of-bounds) /Rect and stops being clickable entirely.
const ATOMIC_SELECTOR = ".entry, .bullets li, table tr, .fitem, .section-title, .subheading, .doc-link";

// Plain body copy (letter paragraphs, numbered terms-and-conditions clauses,
// table cells) isn't a single-line atom like the selector above - a <p> can
// wrap across many lines, and only the *line currently sitting on the break*
// needs protecting, not the whole paragraph. Without this, a proposed break
// landing inside a wrapped line sliced the canvas mid-glyph: the tail of a
// sentence at the bottom of one page, its head at the top of the next.
const LINE_TEXT_SELECTOR = "p, li, td, th";

// A whole `.section` (heading + body, see resumeTemplate's renderSection) that
// fits on one page is kept together: if a page break would land inside it, the
// break moves up to just before the section instead, so a short section is
// never split across two pages. A section too tall for any single page still
// has to split - it does so only between entries/rows (the atomic elements
// above), and a split table repeats its header row on the next page.
const SECTION_SELECTOR = ".section";

/** Per-rendered-line ranges (not per-element) for LINE_TEXT_SELECTOR elements,
 *  via Range.getClientRects() - one rect per wrapped line, so a page break can
 *  be pulled back to just before the line it would otherwise cut through. */
function lineRanges(container: HTMLElement): { top: number; bottom: number }[] {
  const originTop = container.getBoundingClientRect().top;
  const doc = container.ownerDocument;
  const ranges: { top: number; bottom: number }[] = [];
  for (const el of Array.from(container.querySelectorAll<HTMLElement>(LINE_TEXT_SELECTOR))) {
    const range = doc.createRange();
    range.selectNodeContents(el);
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.height === 0) continue;
      ranges.push({ top: (rect.top - originTop) * RENDER_SCALE, bottom: (rect.bottom - originTop) * RENDER_SCALE });
    }
  }
  return ranges;
}

// html2canvas finds where to draw each line of text by measuring a hidden probe
// (a <div> holding a <span> of sample text and a 1px <img>) appended to the TOP
// document's <body> - not the iframe the document is rendered in. This app's
// global Tailwind reset styles that probe: `img { display: block }` pushes the
// image off the text's baseline, and the page's inherited `line-height: 1.5`
// adds half-leading that html2canvas does not expect. Both make every baseline
// measure too low, so all text was painted a few px below where the browser
// lays it out - onto the bottom border of table cells, clipping descenders.
// The probe is recognisable by its inline styles; neutralise just those two
// rules for the duration of the render. (vertical-align is left alone: the
// probe sets it inline and that is exactly what must win.)
const PROBE_FIX_CSS = `
  body > div[style*="visibility: hidden"][style*="white-space: nowrap"] { line-height: normal !important; }
  body > div[style*="visibility: hidden"][style*="white-space: nowrap"] > img { display: inline !important; }
`;

async function withCleanTextMetrics<T>(run: () => Promise<T>): Promise<T> {
  const style = document.createElement("style");
  style.setAttribute("data-html2canvas-probe-fix", "");
  style.textContent = PROBE_FIX_CSS;
  document.head.appendChild(style);
  try {
    return await run();
  } finally {
    style.remove();
  }
}

function waitForImages(doc: Document): Promise<void> {
  const imgs = Array.from(doc.images);
  if (imgs.length === 0) return Promise.resolve();
  return Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.addEventListener("load", () => resolve());
            img.addEventListener("error", () => resolve());
          })
    )
  ).then(() => undefined);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Bakes an `object-fit: cover` center-crop into the pixel data itself, at
 *  `targetWidth`x`targetHeight` (device pixels). html2canvas never implements
 *  `object-fit` (it just draws the raw image into the element's box), so a
 *  non-square source photo would otherwise render squashed/stretched instead of
 *  cropped - this makes the image itself already the right aspect ratio, so
 *  there's nothing left for html2canvas to get wrong. */
async function cropToCover(blob: Blob, targetWidth: number, targetHeight: number): Promise<string> {
  const width = Math.max(1, Math.round(targetWidth));
  const height = Math.max(1, Math.round(targetHeight));
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blobToDataUrl(blob);

    const targetRatio = width / height;
    const sourceRatio = bitmap.width / bitmap.height;
    let sx = 0, sy = 0, sw = bitmap.width, sh = bitmap.height;
    if (sourceRatio > targetRatio) {
      sw = bitmap.height * targetRatio;
      sx = (bitmap.width - sw) / 2;
    } else if (sourceRatio < targetRatio) {
      sh = bitmap.width / targetRatio;
      sy = (bitmap.height - sh) / 2;
    }
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.92);
  } finally {
    bitmap.close();
  }
}

// Firebase Storage profile photos have no CORS policy for this app's origin -
// html2canvas can't read their pixel data cross-origin (the HTTP fetch succeeds,
// but the browser blocks JS from using the response), so it silently drops them
// from the capture. Routing through our own same-origin proxy and inlining as a
// data: URI sidesteps CORS entirely, instead of depending on Storage bucket config.
// Along the way, any image styled with `object-fit: cover` (e.g. the avatar) gets
// pre-cropped to its rendered box's aspect ratio - see cropToCover above.
async function inlineCrossOriginImages(doc: Document): Promise<void> {
  const imgs = Array.from(doc.images).filter((img) => img.src.startsWith("https://firebasestorage.googleapis.com/"));
  await Promise.all(
    imgs.map(async (img) => {
      try {
        const res = await fetch(`/api/pdf/image-proxy?url=${encodeURIComponent(img.src)}`);
        if (!res.ok) return;
        const blob = await res.blob();
        const rect = img.getBoundingClientRect();
        const isCover = (doc.defaultView ?? window).getComputedStyle(img).objectFit === "cover" && rect.width > 0 && rect.height > 0;
        img.src = isCover
          ? await cropToCover(blob, rect.width * RENDER_SCALE, rect.height * RENDER_SCALE)
          : await blobToDataUrl(blob);
      } catch {
        // Leave the original (cross-origin) src - html2canvas will just skip it as before.
      }
    })
  );
}

type Range1D = { top: number; bottom: number };

/** Bottom (canvas px) of the first thing that must stay on the same page as
 *  the heading `el` directly above it - so a heading is never stranded alone
 *  at the foot of a page. For a table that is the header row plus the first
 *  data row; for a stacked heading (section title straight above a
 *  subheading) it chains to what follows that one. */
function leadBottom(el: HTMLElement, originTop: number): number {
  const rectBottom = (e: Element) => (e.getBoundingClientRect().bottom - originTop) * RENDER_SCALE;
  const next = el.nextElementSibling as HTMLElement | null;
  if (!next) return rectBottom(el);
  if (next.matches(".subheading")) return leadBottom(next, originTop);
  if (next.matches("table")) {
    const rows = next.querySelectorAll("tr");
    return rectBottom(rows[Math.min(1, rows.length - 1)] ?? next);
  }
  const unit = next.matches(ATOMIC_SELECTOR) ? next : next.querySelector<HTMLElement>(ATOMIC_SELECTOR);
  if (unit) return rectBottom(unit);
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(next);
  const first = Array.from(range.getClientRects()).find((r) => r.height > 0);
  return first ? (first.bottom - originTop) * RENDER_SCALE : rectBottom(next);
}

/** Canvas-pixel [top, bottom] ranges a page break must not land inside, sorted
 *  by top: every atomic element, every wrapped text line, each heading together
 *  with its first piece of content, and every section short enough to fit on
 *  one page whole. */
function atomicRanges(container: HTMLElement, pageHeightPx: number): Range1D[] {
  const originTop = container.getBoundingClientRect().top;
  const ranges: Range1D[] = Array.from(container.querySelectorAll<HTMLElement>(ATOMIC_SELECTOR)).map((el) => {
    const rect = el.getBoundingClientRect();
    return { top: (rect.top - originTop) * RENDER_SCALE, bottom: (rect.bottom - originTop) * RENDER_SCALE };
  });
  for (const el of Array.from(container.querySelectorAll<HTMLElement>(".section-title, .subheading"))) {
    const top = (el.getBoundingClientRect().top - originTop) * RENDER_SCALE;
    ranges.push({ top, bottom: Math.max(top, leadBottom(el, originTop)) });
  }
  // A repeated header row must stay glued to the row that follows it: without
  // this it can fit at the very foot of one page while its data row starts the
  // next, leaving a header with nothing under it.
  for (const head of Array.from(container.querySelectorAll<HTMLElement>("tr.repeat-head"))) {
    const following = head.nextElementSibling as HTMLElement | null;
    const top = (head.getBoundingClientRect().top - originTop) * RENDER_SCALE;
    const bottom = ((following ?? head).getBoundingClientRect().bottom - originTop) * RENDER_SCALE;
    ranges.push({ top, bottom });
  }
  for (const el of Array.from(container.querySelectorAll<HTMLElement>(SECTION_SELECTOR))) {
    const rect = el.getBoundingClientRect();
    const top = (rect.top - originTop) * RENDER_SCALE;
    const bottom = (rect.bottom - originTop) * RENDER_SCALE;
    if (bottom - top <= pageHeightPx) ranges.push({ top, bottom });
  }
  ranges.push(...lineRanges(container));
  ranges.sort((a, b) => a.top - b.top);
  return ranges;
}

interface PdfLinkAnnotation {
  pageIndex: number;
  x: number; y: number; w: number; h: number; // all in mm, relative to page top-left
  url: string;
}

/** Walks every <a href> inside `container` and maps their rendered bounding
 *  rectangles to PDF page coordinates (mm) so jsPDF can stamp invisible
 *  clickable annotations on top of the rasterized JPEG pages.
 *
 *  Must be called while the container is still in the DOM (after html2canvas
 *  capture but before the container is removed from the document). */
function extractLinkAnnotations(
  container: HTMLElement,
  pxPerMm: number,
  breaks: number[],
): PdfLinkAnnotation[] {
  const origin = container.getBoundingClientRect();
  const annotations: PdfLinkAnnotation[] = [];

  for (const a of Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const href = a.getAttribute("href");
    if (!href || !href.startsWith("http")) continue;

    const rect = a.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;

    // Canvas-pixel coords relative to the page container
    const topPx  = (rect.top  - origin.top)  * RENDER_SCALE;
    const leftPx = (rect.left - origin.left) * RENDER_SCALE;
    const wPx    = rect.width  * RENDER_SCALE;
    const hPx    = rect.height * RENDER_SCALE;

    // Which PDF page does this link's top edge fall on?
    let pageIndex = 0;
    let pageStartPx = 0;
    for (let i = 0; i < breaks.length; i++) {
      const start = i === 0 ? 0 : breaks[i - 1];
      if (topPx >= start && topPx < breaks[i]) {
        pageIndex   = i;
        pageStartPx = start;
        break;
      }
    }

    annotations.push({
      pageIndex,
      x: leftPx / pxPerMm,
      y: (topPx - pageStartPx) / pxPerMm,
      w: wPx / pxPerMm,
      h: hPx / pxPerMm,
      url: href,
    });
  }

  return annotations;
}

/** Walks forward in page-height increments, pulling each proposed break back to
 *  just before any range it would otherwise cut through - the outermost one
 *  that starts on this page, repeated until nothing straddles it. Falls back to
 *  cutting anyway if a single element is taller than a full page. */
function computePageBreaks(totalHeight: number, firstPageHeight: number, ranges: Range1D[], laterPageHeight = firstPageHeight): number[] {
  const breaks: number[] = [];
  let cursor = 0;
  while (cursor < totalHeight) {
    const pageHeight = breaks.length === 0 ? firstPageHeight : laterPageHeight;
    let proposed = Math.min(cursor + pageHeight, totalHeight);
    if (proposed < totalHeight) {
      for (;;) {
        const at = proposed;
        const straddling = ranges.filter((r) => r.top < at && r.bottom > at && r.top > cursor);
        if (straddling.length === 0) break;
        proposed = Math.min(...straddling.map((r) => r.top));
      }
    }
    if (proposed <= cursor) proposed = Math.min(cursor + pageHeight, totalHeight); // unavoidable oversized element
    breaks.push(proposed);
    cursor = proposed;
  }
  return breaks;
}

/** A copy of a table's header row for the top of a continuation page. Tables drawn with
 *  `border-collapse: separate` often put the top line on the TABLE (cells draw only right / bottom), so a copy
 *  placed mid-table would start the page with no top line - the table looked cut off. Each copied cell that draws
 *  no top line of its own gets the line its table's top edge draws. */
function headerClone(header: HTMLTableRowElement): HTMLTableRowElement {
  const clone = header.cloneNode(true) as HTMLTableRowElement;
  clone.classList.add("repeat-head");
  const table = header.closest("table");
  const win = header.ownerDocument.defaultView;
  if (!table || !win) return clone;
  const t = win.getComputedStyle(table);
  if (t.borderCollapse === "collapse") return clone;
  const line = (w: string, st: string, c: string) => (parseFloat(w) > 0 && st !== "none" ? `${w} ${st} ${c}` : "");
  const top = line(t.borderTopWidth, t.borderTopStyle, t.borderTopColor);
  const originals = Array.from(header.cells);
  Array.from(clone.cells).forEach((cell, i) => {
    const cs = originals[i] ? win.getComputedStyle(originals[i]) : null;
    if (top && cs && parseFloat(cs.borderTopWidth) === 0) cell.style.borderTop = top;
  });
  return clone;
}

/** A table that continues onto another page gets its header row repeated at
 *  the top of that page, so a reader of page 2 still knows what each column is.
 *
 *  Inserting a header row shifts everything below it, which can move the page
 *  breaks, so this iterates: lay out with the headers placed so far, find where
 *  the breaks now fall, and re-place headers - until the placement stops
 *  changing (it settles within a couple of passes; capped as a safety net). */
function repeatTableHeaders(target: HTMLElement, pageHeightPx: number, laterPageHeightPx = pageHeightPx): void {
  const originTop = () => target.getBoundingClientRect().top;
  const headerOf = (table: HTMLTableElement): HTMLTableRowElement | null => {
    const first = table.querySelector<HTMLTableRowElement>("tr:not(.repeat-head)");
    return first && first.querySelector("th") ? first : null;
  };

  let applied = new Set<HTMLTableRowElement>(); // data rows that currently have a header clone inserted above them
  for (let pass = 0; pass < 8; pass++) {
    target.querySelectorAll("tr.repeat-head").forEach((r) => r.remove());
    for (const row of applied) {
      const header = headerOf(row.closest("table") as HTMLTableElement);
      if (header) row.parentNode?.insertBefore(headerClone(header), row);
    }

    const total = target.getBoundingClientRect().height * RENDER_SCALE;
    const breaks = computePageBreaks(total, pageHeightPx, atomicRanges(target, pageHeightPx), laterPageHeightPx).slice(0, -1);
    const wanted = new Set<HTMLTableRowElement>();
    const top0 = originTop();
    for (const at of breaks) {
      for (const table of Array.from(target.querySelectorAll<HTMLTableElement>("table"))) {
        const header = headerOf(table);
        if (!header) continue;
        const rect = table.getBoundingClientRect();
        if (!((rect.top - top0) * RENDER_SCALE < at && (rect.bottom - top0) * RENDER_SCALE > at)) continue;
        // First real data row at or below the break (skipping the header and any clones).
        const next = Array.from(table.querySelectorAll<HTMLTableRowElement>("tr:not(.repeat-head)")).find(
          (r) => r !== header && (r.getBoundingClientRect().top - top0) * RENDER_SCALE >= at - 1
        );
        if (next) wanted.add(next);
      }
    }
    const same = wanted.size === applied.size && Array.from(wanted).every((r) => applied.has(r));
    applied = wanted;
    if (same) return;
  }
  // Not settled within the cap: leave the last placement in the DOM and carry on.
  target.querySelectorAll("tr.repeat-head").forEach((r) => r.remove());
  for (const row of applied) {
    const header = headerOf(row.closest("table") as HTMLTableElement);
    if (header) row.parentNode?.insertBefore(headerClone(header), row);
  }
}

const FOOTER_MM = 9;

/** One horizontal strip of the document (e.g. the header stamped on continuation pages) as a JPEG. */
async function captureStrip(target: HTMLElement, widthCss: number, top: number, height: number, windowHeight?: number): Promise<string> {
  const canvas = await withCleanTextMetrics(() => html2canvas(target, {
    scale: RENDER_SCALE, useCORS: true, backgroundColor: "#ffffff",
    x: 0, y: top, width: widthCss, height,
    windowWidth: widthCss, windowHeight: windowHeight ?? Math.ceil(target.getBoundingClientRect().height), scrollX: 0, scrollY: 0,
  }));
  return canvas.toDataURL("image/jpeg", 0.95);
}

export interface PdfRenderOptions {
  /** A4 landscape pages (297 x 210 mm); the HTML must be laid out 297mm wide (buildReportPdfHtml's `landscape`). */
  landscape?: boolean;
  /** "Page x of y" at the foot of every page (a strip at the bottom of each page is kept free for it). */
  pageNumbers?: boolean;
  /** Keep the whole document on ONE A4 page: when it is taller than a page it is scaled down (never cut, never split),
   *  centred, instead of continuing on a second page. A document that already fits is left at full size. */
  fitOnePage?: boolean;
  /** ONE continuous page, as tall as the content needs (no A4 page breaks, no rows cut, header printed once at the top). */
  continuous?: boolean;
}

/** Renders `html` off-screen, captures it as a canvas, and slices it into A4
 *  pages inside a jsPDF document. Shared core for both renderHtmlToPdf (saves
 *  to disk) and renderHtmlToPdfBlob (returns bytes, e.g. to attach to an email) —
 *  keep any future changes to the rendering pipeline in this one place.
 *
 *  `existingPdf`, when passed, appends this document's pages onto it instead
 *  of starting a fresh one (see renderMultiHtmlToPdf below) - every page this
 *  call adds, including its first, goes through pdf.addPage() in that case,
 *  since the passed-in document already has at least one page of its own. */
async function renderHtmlToPdfDocument(html: string, existingPdf?: jsPDF, opts: PdfRenderOptions = {}): Promise<jsPDF> {
  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.top = "0";
  container.style.left = "-10000px";
  container.style.zIndex = "-1";
  document.body.appendChild(container);

  const iframe = document.createElement("iframe");
  iframe.style.width = opts.landscape ? "297mm" : "210mm";
  iframe.style.border = "none";
  container.appendChild(iframe);

  try {
    const doc = iframe.contentDocument;
    if (!doc) throw new Error("Unable to prepare the document for PDF rendering.");
    doc.open();
    doc.write(html);
    doc.close();

    await inlineCrossOriginImages(doc);
    await waitForImages(doc);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    const target = (doc.querySelector(".page") as HTMLElement | null) ?? doc.body;
    iframe.style.height = `${target.scrollHeight}px`;

    // Page geometry in CSS px (the template is a fixed 210mm-wide column).
    // Measured with getBoundingClientRect, not scrollHeight, so a fractional
    // height is rounded UP rather than down - rounding down shaved the last
    // line (the footer) off the final page.
    const widthCss = Math.ceil(target.getBoundingClientRect().width);
    const pageWmm = opts.landscape ? A4_HEIGHT_MM : A4_WIDTH_MM;
    const pageHmm = opts.landscape ? A4_WIDTH_MM : A4_HEIGHT_MM;
    const pxPerMm = (widthCss * RENDER_SCALE) / pageWmm;
    const pageHeightPx = pageHmm * pxPerMm;

    // Repeat table headers on continuation pages BEFORE measuring the final
    // layout (it inserts rows, so the height and break positions change).
    // What is stamped at the top of every continuation page (so later pages are that much shorter):
    //  - a `.pdf-running-header` (a slim one-line header) when the document has one - it is captured here and then
    //    taken out of the flow, so it never shows on page 1;
    //  - else the `.pdf-page-header` (the letterhead), measured down to the next element so the space under it
    //    comes along - measured without it, the first line of a continuation page sat right on the letterhead.
    const runningEl = target.querySelector<HTMLElement>(".pdf-running-header");
    const pageHeaderEl = runningEl ?? target.querySelector<HTMLElement>(".pdf-page-header");
    const headBox = (el: HTMLElement) => {
      const top = el.getBoundingClientRect().top - target.getBoundingClientRect().top;
      const next = el.nextElementSibling as HTMLElement | null;
      const bottom = next && !runningEl ? next.getBoundingClientRect().top - target.getBoundingClientRect().top : top + el.getBoundingClientRect().height;
      return { top, height: Math.ceil(Math.max(bottom - top, el.getBoundingClientRect().height)) };
    };
    // The running header is taken with the page's top margin above it, down to its own bottom edge (its padding is
    // the gap) - never past it, or the top of the letterhead below (the logo) came along onto every page.
    const head = runningEl
      ? { top: 0, height: Math.floor(runningEl.getBoundingClientRect().bottom - target.getBoundingClientRect().top) }
      : pageHeaderEl ? headBox(pageHeaderEl) : null;
    const pageHeaderPx = head ? head.height * RENDER_SCALE : 0;
    let pageHeaderImg: string | null = null;
    if (runningEl && head) {
      pageHeaderImg = await captureStrip(target, widthCss, head.top, head.height);
      runningEl.style.display = "none";
    }
    const footerPx = opts.pageNumbers ? FOOTER_MM * pxPerMm : 0;
    const firstPageHeightPx = pageHeightPx - footerPx;
    const laterPageHeightPx = pageHeightPx - pageHeaderPx - footerPx;
    if (!opts.fitOnePage && !opts.continuous) repeatTableHeaders(target, firstPageHeightPx, laterPageHeightPx);
    const totalCss = Math.ceil(target.getBoundingClientRect().height);
    iframe.style.height = `${totalCss + 40}px`;

    // Canvas-px (CSS px x RENDER_SCALE) geometry, as the break helpers expect.
    const totalHeight = totalCss * RENDER_SCALE;
    // Continuous: cut into A4-height strips only to keep each canvas small (browser canvas limits); the strips are
    // laid back to back on ONE tall page, so the cuts never show.
    const stripPx = pageHeightPx;
    const continuousBreaks: number[] = [];
    for (let at = stripPx; at < totalHeight + stripPx; at += stripPx) continuousBreaks.push(Math.min(at, totalHeight));
    const breaks = opts.continuous ? continuousBreaks : opts.fitOnePage ? [totalHeight] : computePageBreaks(totalHeight, firstPageHeightPx, atomicRanges(target, pageHeightPx), laterPageHeightPx);

    // Extract link positions while the iframe is still in the DOM - before
    // the finally block removes it.
    const linkAnnotations = extractLinkAnnotations(target, pxPerMm, breaks);
    const pageHeaderMm = pageHeaderPx / pxPerMm;

    // Each page is captured on its OWN small canvas (html2canvas crops to the
    // y/height window) instead of rasterising the whole document once and
    // slicing it. One canvas for a long resume gets enormous (width x scale x
    // total height), and browsers cap canvas size - iOS Safari and many
    // Android browsers at ~16.7M pixels, i.e. only a few pages - so a long
    // resume came out blank/truncated past that point. A single page is always
    // well inside every browser's limit, so the full document is always kept.
    const contentMm = totalHeight / pxPerMm;
    const pdf = existingPdf ?? (opts.continuous
      ? new jsPDF({ unit: "mm", format: [pageWmm, Math.max(contentMm, 20)], orientation: contentMm >= pageWmm ? "portrait" : "landscape" })
      : new jsPDF({ unit: "mm", format: "a4", orientation: opts.landscape ? "landscape" : "portrait" }));
    if (!opts.continuous && !runningEl && pageHeaderEl && head && breaks.length > 1) pageHeaderImg = await captureStrip(target, widthCss, head.top, head.height, totalCss);
    let cursor = 0;
    for (let i = 0; i < breaks.length; i++) {
      const breakAt = breaks[i];
      const sliceHeightPx = Math.max(1, Math.round(breakAt - cursor));
      const canvas = await withCleanTextMetrics(() => html2canvas(target, {
        scale: RENDER_SCALE,
        useCORS: true,
        backgroundColor: "#ffffff",
        x: 0,
        y: cursor / RENDER_SCALE,
        width: widthCss,
        height: sliceHeightPx / RENDER_SCALE,
        windowWidth: widthCss,
        windowHeight: totalCss,
        scrollX: 0,
        scrollY: 0,
      }));
      const imgData = canvas.toDataURL("image/jpeg", 0.95);
      if (opts.continuous) {
        pdf.addImage(imgData, "JPEG", 0, cursor / pxPerMm, pageWmm, sliceHeightPx / pxPerMm);
        cursor = breakAt;
        continue;
      }
      if (existingPdf || i > 0) pdf.addPage("a4", opts.landscape ? "landscape" : "portrait");
      const offsetMm = i > 0 && pageHeaderImg ? pageHeaderMm : 0;
      if (offsetMm > 0 && pageHeaderImg) pdf.addImage(pageHeaderImg, "JPEG", 0, 0, pageWmm, pageHeaderMm);
      if (opts.fitOnePage && sliceHeightPx > pageHeightPx) {
        // Taller than one page: shrink uniformly so every line still shows, centred across the page width.
        const f = pageHeightPx / sliceHeightPx;
        pdf.addImage(imgData, "JPEG", (pageWmm - pageWmm * f) / 2, 0, pageWmm * f, pageHmm);
      } else {
        pdf.addImage(imgData, "JPEG", 0, offsetMm, pageWmm, sliceHeightPx / pxPerMm);
      }

      // Stamp invisible clickable hyperlink rectangles over each link on this page
      for (const ann of linkAnnotations) {
        if (ann.pageIndex === i) {
          pdf.link(ann.x, ann.y + offsetMm, ann.w, ann.h, { url: ann.url });
        }
      }

      cursor = breakAt;
    }

    if (opts.pageNumbers && !existingPdf) {
      const n = pdf.getNumberOfPages();
      for (let i = 1; i <= n; i++) {
        pdf.setPage(i);
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        pdf.setTextColor(90);
        pdf.text(`Page ${i} of ${n}`, pageWmm - 10, pageHmm - 4, { align: "right" });
      }
    }

    return pdf;
  } finally {
    document.body.removeChild(container);
  }
}

/** Renders `html` to a PDF and saves it to disk as `filename` (should end in .pdf). */
export async function renderHtmlToPdf(html: string, filename: string, opts?: PdfRenderOptions): Promise<void> {
  const key = await contentKey([html], opts);
  const kept = key ? takeCached(key) : null;
  if (kept) { showBlob(kept, filename); return; }
  const pdf = await renderHtmlToPdfDocument(html, undefined, opts);
  if (key) keepCached(key, pdf.output("blob"));
  pdf.save(filename);
}

// ── Repeat downloads ──────────────────────────────────────────────────────────
// Drawing a PDF is slow. When the very same document is asked for again in this tab, the copy built a moment ago
// is shown again instead of being drawn and saved a second time. "The same" is exact: the key is a SHA-256 of the complete HTML (every figure, date and
// name in it) plus the layout options, so any change in the data gives a different key and a fresh PDF. The copies
// live in this tab's memory only, a few at a time, and expire after ten minutes.
const KEEP_MS = 10 * 60 * 1000;
const KEEP_MAX = 4;
const kept = new Map<string, { blob: Blob; at: number }>();

async function contentKey(htmls: string[], opts?: PdfRenderOptions): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null;
    const bytes = new TextEncoder().encode(JSON.stringify([htmls, opts ?? null]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null; // no hash available: just build it again
  }
}

function takeCached(key: string): Blob | null {
  const hit = kept.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > KEEP_MS) { kept.delete(key); return null; }
  return hit.blob;
}

function keepCached(key: string, blob: Blob): void {
  const now = Date.now();
  for (const [k, v] of kept) if (now - v.at > KEEP_MS) kept.delete(k);
  kept.set(key, { blob, at: now });
  while (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value as string);
}

/** Opens the copy built earlier in a new tab (the browser's PDF viewer) instead of saving the file a second time. */
function showBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener";
  a.title = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS);
}

/** Renders several print-ready HTML documents, one after another, into ONE
 *  combined PDF (each document's own pages land back-to-back, in order) - e.g.
 *  every department's section timetable bundled into a single downloadable
 *  file instead of one PDF per section. */
export async function renderMultiHtmlToPdf(htmls: string[], filename: string, opts?: PdfRenderOptions): Promise<void> {
  if (htmls.length === 0) throw new Error("Nothing to export.");
  const key = await contentKey(htmls, opts);
  const hit = key ? takeCached(key) : null;
  if (hit) { showBlob(hit, filename); return; }
  let pdf: jsPDF | undefined;
  for (const html of htmls) {
    pdf = await renderHtmlToPdfDocument(html, pdf, opts);
  }
  if (key) keepCached(key, pdf!.output("blob"));
  pdf!.save(filename);
}

/** Renders `html` to a PDF and returns the raw bytes as a Blob — e.g. to attach
 *  to an outgoing email instead of downloading it to the browser. */
export async function renderHtmlToPdfBlob(html: string, opts?: PdfRenderOptions): Promise<Blob> {
  const pdf = await renderHtmlToPdfDocument(html, undefined, opts);
  return pdf.output("blob");
}

/** The browser's Print route for a one-page document (window opened on the HTML): keeps a short page as it is,
 *  and shrinks (CSS zoom) a tall one so it still prints on ONE sheet. Call before window.print(). */
export function fitPrintWindowToOnePage(win: Window): void {
  const doc = win.document;
  const target = (doc.querySelector(".page") as HTMLElement | null) ?? doc.body;
  const a4Css = (A4_HEIGHT_MM / 25.4) * 96;
  const h = target.getBoundingClientRect().height;
  if (h > a4Css - 2) doc.body.style.zoom = String((a4Css - 2) / h);
}
