import { describe, expect, it } from "vitest";
import { escAttr, safeAnchor, safeHttpUrl, safeImageSrc } from "@/lib/pdf/safeLink";
import { docLinkRow, getResumeHTML } from "@/lib/pdf/resumeTemplate";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("safeHttpUrl: safe links", () => {
  it.each([
    "https://doi.org/10.1000/xyz123",
    "http://example.com/a",
    "HTTPS://Example.com/Path",
    "https://firebasestorage.googleapis.com/v0/b/x.appspot.com/o/a%2Fb.pdf?alt=media&token=abc-123",
    "https://drive.google.com/file/d/1AbC/view?usp=sharing",
    "https://example.com:8443/x#frag",
  ])("keeps %s unchanged", (u) => expect(safeHttpUrl(u)).toBe(u));
  it("trims, and adds https:// to a bare host", () => {
    expect(safeHttpUrl("  https://a.com/x  ")).toBe("https://a.com/x");
    expect(safeHttpUrl("doi.org/10.1000/x")).toBe("https://doi.org/10.1000/x");
    expect(safeHttpUrl("www.springer.com")).toBe("https://www.springer.com");
  });
});

describe("safeHttpUrl: unsafe protocols", () => {
  it.each([
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)",
    "file:///etc/passwd", "blob:https://a.com/x", "ftp://a.com/x", "mailto:a@b.com", "tel:+911234567890", "about:blank", "intent://x#Intent;end",
  ])("refuses %s", (u) => expect(safeHttpUrl(u)).toBeNull());
  it.each([
    "java\tscript:alert(1)", "java\nscript:alert(1)", " \u0001javascript:alert(1)", "java\u200bscript:alert(1)",
    "\u202ejavascript:alert(1)", "javascript\u0000:alert(1)", "https://a.com\\@evil.com",
  ])("refuses disguised %j", (u) => expect(safeHttpUrl(u)).toBeNull());
});

describe("safeHttpUrl: malformed input", () => {
  it.each([
    "http:evil", "https://", "https:///x", "ds", "my book", "a b.com", "https://a.com/a b",
    'https://a.com/"onmouseover="x', "https://a.com/<b>", "https://user:pass@a.com/", "https://u@a.com/", `https://a.com/${"a".repeat(2100)}`, "",
    "   ", "localhost:3000",
  ])("refuses %j", (u) => expect(safeHttpUrl(u)).toBeNull());
  it.each([null, undefined, 12, {}, [], true])("refuses non-string %j", (u) => expect(safeHttpUrl(u)).toBeNull());
});

describe("safeImageSrc / escAttr / safeAnchor", () => {
  it("allows raster data images and https, refuses the rest", () => {
    expect(safeImageSrc(PNG)).toBe(PNG);
    expect(safeImageSrc("https://a.com/p.jpg")).toBe("https://a.com/p.jpg");
    expect(safeImageSrc("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(safeImageSrc("data:text/html;base64,PGI+")).toBeNull();
    expect(safeImageSrc("javascript:alert(1)")).toBeNull();
    expect(safeImageSrc(`data:image/png;base64,${"A".repeat(3_000_001)}`)).toBeNull();
    expect(safeImageSrc(5)).toBeNull();
  });
  it("escapes attribute characters", () => {
    expect(escAttr(`a&b<c>"d'e`)).toBe("a&amp;b&lt;c&gt;&quot;d&#39;e");
    expect(escAttr(null)).toBe("");
  });
  it("builds an anchor only for a safe link", () => {
    expect(safeAnchor("https://a.com/x?a=1&b=2", "Go", "color:#000;")).toBe('<a href="https://a.com/x?a=1&amp;b=2" target="_blank" style="color:#000;">Go</a>');
    expect(safeAnchor("javascript:alert(1)", "Go")).toBe("");
  });
});

describe("resume template", () => {
  const pub = (driveLink: string) => ({ name: "Dr X", researchPublications: [{ title: "My Paper", driveLink }] }) as never;
  it("keeps a valid publication link", () => {
    const h = getResumeHTML(pub("https://doi.org/10.1/x"));
    expect(h).toContain('<a href="https://doi.org/10.1/x" target="_blank">View Publication ↗</a>');
  });
  it.each(["javascript:alert(1)", "data:text/html,x", "vbscript:x", "file:///c", "http:evil", 'https://a.com/" onclick="x'])(
    "drops %s but still lists the publication", (bad) => {
      const h = getResumeHTML(pub(bad));
      expect(h).toContain("My Paper");
      expect(h).not.toContain("View Publication");
      expect(h).not.toContain("onclick=");
    });
  it("handles education certificate, uploaded resume and docLinkRow", () => {
    const ok = getResumeHTML({ name: "Dr X", resumeUrl: "https://a.com/r.pdf" } as never);
    expect(ok).toContain('href="https://a.com/r.pdf"');
    const bad = getResumeHTML({ name: "Dr X", resumeUrl: "javascript:alert(1)" } as never);
    expect(bad).not.toContain("javascript:");
    expect(docLinkRow("Cert", "https://a.com/c")).toContain('href="https://a.com/c"');
    expect(docLinkRow("Cert", "javascript:alert(1)")).not.toContain("href");
  });
  it("falls back to initials for an unsafe photo", () => {
    expect(getResumeHTML({ name: "Dr X", profilePhotoUrl: "https://a.com/p.jpg" } as never)).toContain('<img class="avatar" src="https://a.com/p.jpg"');
    const bad = getResumeHTML({ name: "Dr X", profilePhotoUrl: "javascript:alert(1)" } as never);
    expect(bad).not.toContain("javascript:");
    expect(bad).not.toContain('<img class="avatar"');
  });
});
