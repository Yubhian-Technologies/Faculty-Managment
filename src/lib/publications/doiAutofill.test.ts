import { afterEach, describe, expect, it, vi } from "vitest";
import { applicableDoiPatch, crossrefToPatch, DoiFetchTimeout, fetchDoiMetadata, formatIssn, plainCrossrefText, toBareDoi } from "@/lib/publications/doiAutofill";
import type { PublicationDetails } from "@/types";

afterEach(() => vi.useRealTimers());

const msg = (over: Record<string, unknown> = {}) => ({
  DOI: "10.1000/xyz", type: "journal-article", title: ["A Study"], publisher: "Springer", "container-title": ["Nature"],
  ISSN: ["12345678"], issued: { "date-parts": [[2024, 3]] }, URL: "https://doi.org/10.1000/xyz",
  author: [{ given: "Asha", family: "Rao", affiliation: [{ name: "JNTUK" }] }, { given: "Ravi", family: "K" }], ...over,
});
const okFetch = (message: unknown) => vi.fn(async () => ({ ok: true, json: async () => ({ message }) }) as unknown as Response);
const form = (o: Partial<PublicationDetails> = {}) => ({ type: "JOURNAL", title: "", doi: "", journalName: "", authors: [], ...o }) as unknown as PublicationDetails;

describe("plainCrossrefText (markup in titles)", () => {
  it.each([
    ["<i>Escherichia coli</i> growth", "Escherichia coli growth"],
    ["H<sub>2</sub>O splitting", "H2O splitting"],
    ["<jats:italic>Deep</jats:italic> learning", "Deep learning"],
    ["Tom &amp; Jerry &lt;3", "Tom & Jerry <3"],
    ["a&#233;b &#x41;", "aéb A"],
    ["x <script>alert(1)</script> y", "x y"],
    ["<b onclick=\"x()\">Bold</b>", "Bold"],
    ["  many \n\t spaces ", "many spaces"],
    ["bad &#99999999; ent", "bad ent"],
    ["unknown &foo; stays", "unknown &foo; stays"],
  ])("%j -> %j", (raw, out) => expect(plainCrossrefText(raw)).toBe(out));
  it.each([null, undefined, 5, {}, []])("non-string %j -> empty", (v) => expect(plainCrossrefText(v)).toBe(""));
});

describe("crossrefToPatch (existing autofill kept)", () => {
  it("fills what the record has", () => {
    const p = crossrefToPatch(msg(), "10.1000/xyz", "JOURNAL")!;
    expect(p).toMatchObject({ doi: "10.1000/xyz", title: "A Study", publisherName: "Springer", journalName: "Nature", issnNumber: "1234-5678", monthYearOfPublication: "2024-03", publishedPaperLink: "https://doi.org/10.1000/xyz" });
    expect(p.authors).toHaveLength(2);
    expect(p.authors![0]).toMatchObject({ name: "Asha Rao", category: "FIRST_AUTHOR", affiliationCollegeName: "JNTUK" });
    expect(p.type).toBeUndefined();
  });
  it("switches the type and venue field for a conference paper", () => {
    const p = crossrefToPatch(msg({ type: "proceedings-article" }), "d", "JOURNAL")!;
    expect(p).toMatchObject({ type: "CONFERENCE", conferenceName: "Nature" });
    expect(p.journalName).toBeUndefined();
  });
  it("puts plain text in the title", () => {
    expect(crossrefToPatch(msg({ title: ["<i>E. coli</i> &amp; <sup>13</sup>C"] }), "d", "JOURNAL")!.title).toBe("E. coli & 13C");
  });
  it("tolerates malformed pieces without throwing", () => {
    for (const bad of [null, "x", 5, [], { title: "no list", author: "x", ISSN: 5, issued: 7, "container-title": {} }, { author: [null, 3, {}], title: [5] }]) {
      const p = crossrefToPatch(bad, "10.1/x", "JOURNAL");
      if (p) expect(p.doi).toBe("10.1/x");
    }
    expect(crossrefToPatch(null, "d", "JOURNAL")).toBeNull();
    expect(crossrefToPatch(msg({ URL: "javascript:alert(1)" }), "d", "JOURNAL")!.publishedPaperLink).toBeUndefined();
    expect(crossrefToPatch(msg({ issued: { "date-parts": [[99999, 13]] } }), "d", "JOURNAL")!.monthYearOfPublication).toBeUndefined();
  });
});

describe("fetchDoiMetadata", () => {
  it("returns the patch and asks Crossref for the encoded bare DOI", async () => {
    const f = okFetch(msg());
    const p = await fetchDoiMetadata("https://doi.org/10.1000/a b", "JOURNAL", { fetchImpl: f as never });
    expect(p?.title).toBe("A Study");
    expect((f.mock.calls[0] as unknown[])[0]).toBe("https://api.crossref.org/works/10.1000%2Fa%20b");
  });
  it("not found / not ok / malformed responses give null", async () => {
    expect(await fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: (async () => ({ ok: false })) as never })).toBeNull();
    expect(await fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: (async () => ({ ok: true, json: async () => { throw new SyntaxError("bad"); } })) as never })).toBeNull();
    expect(await fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: (async () => ({ ok: true, json: async () => ({}) })) as never })).toBeNull();
    expect(await fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: (async () => ({ ok: true, json: async () => "text" })) as never })).toBeNull();
  });
  it("network failure is rethrown (not a timeout)", async () => {
    const err = await fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: (async () => { throw new TypeError("offline"); }) as never }).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
  });
  const hanging = ((_u: string, init: RequestInit) => new Promise((_res, rej) => {
    init.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
  })) as never;
  it("times out when Crossref is slow", async () => {
    vi.useFakeTimers();
    const pending = fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: hanging, timeoutMs: 5000 }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(4999);
    let settled = false; void pending.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    expect(await pending).toBeInstanceOf(DoiFetchTimeout);
  });
  it("a caller abort (new lookup / unmount) also stops it", async () => {
    const c = new AbortController();
    const pending = fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: hanging, signal: c.signal }).catch((e) => e);
    c.abort();
    expect(await pending).toBeInstanceOf(DoiFetchTimeout);
  });
  it("an already-aborted signal never waits", async () => {
    const c = new AbortController(); c.abort();
    expect(await fetchDoiMetadata("1/x", "JOURNAL", { fetchImpl: hanging, signal: c.signal }).catch((e) => e)).toBeInstanceOf(DoiFetchTimeout);
  });
});

describe("applicableDoiPatch (slow answer vs. user edits)", () => {
  const patch = { doi: "10.1/x", title: "Fetched", publisherName: "Fetched Pub", journalName: "Nature", issnNumber: "1234-5678" } as Partial<PublicationDetails>;
  it("fills every untouched field", () => {
    const s = form();
    expect(applicableDoiPatch(s, { ...s }, patch)).toEqual(patch);
  });
  it("keeps what the person typed while the lookup was running", () => {
    const s = form();
    const now = form({ title: "My own title" });
    const out = applicableDoiPatch(s, now, patch);
    expect(out.title).toBeUndefined();
    expect(out).toMatchObject({ publisherName: "Fetched Pub", journalName: "Nature" });
  });
  it("keeps a field the person cleared or changed from a pre-filled value", () => {
    const s = form({ title: "Old" });
    expect(applicableDoiPatch(s, form({ title: "" }), patch).title).toBeUndefined();
    expect(applicableDoiPatch(s, form({ title: "Old" }), patch).title).toBe("Fetched");
  });
  it("does not replace an author list that was edited", () => {
    const s = form();
    const now = form({ authors: [{ name: "Me" }] as never });
    expect(applicableDoiPatch(s, now, { authors: [{ name: "Fetched" }] as never }).authors).toBeUndefined();
  });
  it("drops venue / ISSN values when the type changed meanwhile, keeps the rest", () => {
    const s = form();
    const now = form({ type: "CONFERENCE" });
    const out = applicableDoiPatch(s, now, patch);
    expect(out.journalName).toBeUndefined();
    expect(out.issnNumber).toBeUndefined();
    expect(out.title).toBe("Fetched");
  });
  it("never writes a type the person has changed", () => {
    const s = form();
    expect(applicableDoiPatch(s, form({ type: "TEXT_BOOK" }), { type: "CONFERENCE" } as never).type).toBeUndefined();
  });
});

describe("helpers", () => {
  it("toBareDoi / formatIssn unchanged", () => {
    expect(toBareDoi(" https://doi.org/10.1/x ")).toBe("10.1/x");
    expect(toBareDoi("doi: 10.1/x")).toBe("10.1/x");
    expect(formatIssn("12345678")).toBe("1234-5678");
    expect(formatIssn("1234567x")).toBe("1234-567X");
  });
});
