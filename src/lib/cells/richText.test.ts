import { describe, expect, it } from "vitest";
import { plainText, safeHref, sanitizeRich } from "./richText";

describe("rich text of a registration form", () => {
  it("keeps bold, italic, underline and links, in their canonical form", () => {
    expect(sanitizeRich("<strong>a</strong> <em>b</em> <u>c</u>")).toBe("<b>a</b> <i>b</i> <u>c</u>");
    expect(sanitizeRich('<a href="https://x.edu/p?a=1&amp;b=2" onclick="evil()">go</a>')).toBe('<a href="https://x.edu/p?a=1&amp;b=2">go</a>');
  });
  it("drops scripts, handlers and unsafe links", () => {
    expect(sanitizeRich('<img src=x onerror=alert(1)><script>alert(1)</script>hi')).toBe("alert(1)hi");
    expect(sanitizeRich('<a href="javascript:alert(1)">x</a>')).toBe("x");
    expect(sanitizeRich('<span style="color:red">x</span>')).toBe("x");
  });
  it("turns the browser's lines into breaks and closes what was left open", () => {
    expect(sanitizeRich("one<div>two</div><div>three</div>")).toBe("one<br>two<br>three");
    expect(sanitizeRich("<b>open")).toBe("<b>open</b>");
    expect(sanitizeRich("</b>stray")).toBe("stray");
  });
  it("escapes text so nothing typed becomes markup", () => {
    expect(sanitizeRich("a &lt;script&gt; &amp; b")).toBe("a &lt;script&gt; &amp; b");
    expect(sanitizeRich("Q&A < 5")).toBe("Q&amp;A &lt; 5");
  });
  it("is idempotent", () => {
    const once = sanitizeRich('<b>x</b><br><a href="https://a.b">l</a> &amp; y');
    expect(sanitizeRich(once)).toBe(once);
  });
  it("reads the words without the formatting", () => {
    expect(plainText("<b>Hello</b><br>  <i>there</i> &amp; you")).toBe("Hello there & you");
  });
  it("accepts only web and mail links", () => {
    expect(safeHref("https://a.edu")).toBe("https://a.edu");
    expect(safeHref("mailto:a@b.edu")).toBe("mailto:a@b.edu");
    expect(safeHref("ftp://a")).toBeNull();
    expect(safeHref("https://a b")).toBeNull();
  });
});
