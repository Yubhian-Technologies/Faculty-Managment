"use client";

import { InternalFacultyPicker } from "@/components/research/InternalFacultyPicker";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { RequiredMark } from "@/components/shared/ProfileFieldPrimitives";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { checkIsbn, isIsbnRequired, isValidIsbn } from "@/lib/publications/isbn";
import { identityOf } from "@/lib/publications/duplicateWarning";
import type {
  PublicationDetails, PublicationType, PublicationAuthor, PublicationIndex, PublicationQuartile,
  AuthorCategory, AuthorRoleType,
} from "@/types";

const OTHERS_COLLEGE_ID = "OTHERS";

const PUBLICATION_TYPE_LABELS: Record<PublicationType, string> = {
  JOURNAL: "Journal", CONFERENCE: "Conference", BOOK_CHAPTER: "Book Chapter", TEXT_BOOK: "Text Book",
};

const AUTHOR_CATEGORY_LABELS: Record<AuthorCategory, string> = {
  FIRST_AUTHOR: "First Author", CO_AUTHOR: "Co-Author", CORRESPONDING_AUTHOR: "Corresponding Author",
};

const AUTHOR_TYPE_LABELS: Record<AuthorRoleType, string> = { FACULTY: "Faculty", STUDENT: "Student" };

// Shared with the R&D record view so both point at the same sources.
import {
  INDEX_LABELS, INDEX_REFERENCE_URLS, QUARTILE_REFERENCE_URL, IMPACT_FACTOR_REFERENCE_URL,
} from "@/lib/research/publicationReferences";

// Journal indexes distinguish WoS-ESCI/WoS-SCIE; Conference/Book Chapter just use plain WoS.
const INDEX_OPTIONS_BY_TYPE: Record<PublicationType, PublicationIndex[]> = {
  JOURNAL: ["SCOPUS", "WOS_ESCI", "WOS_SCIE"],
  CONFERENCE: ["SCOPUS", "WOS"],
  BOOK_CHAPTER: ["SCOPUS", "WOS"],
  TEXT_BOOK: [],
};

const QUARTILE_OPTIONS: PublicationQuartile[] = ["Q1", "Q2", "Q3", "Q4", "NA"];

const SDG_NAMES: Record<number, string> = {
  1: "No Poverty", 2: "Zero Hunger", 3: "Good Health and Well-being", 4: "Quality Education",
  5: "Gender Equality", 6: "Clean Water and Sanitation", 7: "Affordable and Clean Energy",
  8: "Decent Work and Economic Growth", 9: "Industry, Innovation and Infrastructure",
  10: "Reduced Inequalities", 11: "Sustainable Cities and Communities",
  12: "Responsible Consumption and Production", 13: "Climate Action", 14: "Life Below Water",
  15: "Life on Land", 16: "Peace, Justice and Strong Institutions", 17: "Partnerships for the Goals",
};
const SDG_GOALS = Array.from({ length: 17 }, (_, i) => i + 1);

export function emptyPublicationDetails(): PublicationDetails {
  return { type: "JOURNAL", title: "", authors: [], internalAuthorsCount: 0, externalAuthorsCount: 0 };
}

// Best-effort autofill from a bare DOI (e.g. "10.1000/xyz123", not a full
// URL) via Crossref's public metadata API - fills in whatever the DOI
// record actually has; author Internal/External nature can't be inferred
// from Crossref, so every fetched author starts External and can be
// corrected by hand (e.g. flipped to Internal + Faculty ID for a co-author
// who works here).
// What Crossref calls a record, in our terms. Only the shapes this form can
// actually hold; anything else (a dataset, a preprint, a posted item) leaves
// the type alone for whoever is filling the form to decide.
const CROSSREF_TYPES: Record<string, PublicationType> = {
  "journal-article": "JOURNAL",
  "proceedings-article": "CONFERENCE",
  "book-chapter": "BOOK_CHAPTER",
  "book-part": "BOOK_CHAPTER",
  "book-section": "BOOK_CHAPTER",
  book: "TEXT_BOOK",
  monograph: "TEXT_BOOK",
  "reference-book": "TEXT_BOOK",
  "edited-book": "TEXT_BOOK",
};

// A book record can list several ISBNs (print, electronic, one per edition).
// Take the first that is a real ISBN, print before electronic, so the form is
// never prefilled with a value it would then refuse to submit. Only a book-like
// record carries one, so a journal article is left alone.
function crossrefIsbn(m: Record<string, unknown>): string | undefined {
  const typed = (m["isbn-type"] as { value?: string; type?: string }[] | undefined) ?? [];
  const candidates = [
    ...typed.filter((t) => t.type === "print").map((t) => t.value ?? ""),
    ...typed.filter((t) => t.type !== "print").map((t) => t.value ?? ""),
    ...((m.ISBN as string[] | undefined) ?? []),
  ].map((v) => v.replace(/^.*(?:\/isbn\/|urn:isbn:)/i, "").trim());
  return candidates.find((v) => isValidIsbn(v));
}

// Accept a pasted link as well as a bare DOI.
function toBareDoi(doi: string): string {
  return doi.trim().replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
}

// Whether the college already holds this DOI. Best effort: a failed check shows
// nothing, and saving runs the duplicate check again on the server.
async function fetchDoiWarnings(doi: string, excludeId: string | undefined): Promise<string[]> {
  try {
    const params = new URLSearchParams({ doi: toBareDoi(doi), ...(excludeId ? { excludeId } : {}) });
    const res = await fetch(`/api/college/publications/doi-check?${params}`);
    if (!res.ok) return [];
    return ((await res.json()) as { warnings?: string[] }).warnings ?? [];
  } catch {
    return [];
  }
}

async function fetchDoiMetadata(doi: string, type: PublicationType): Promise<Partial<PublicationDetails> | null> {
  const bareDoi = toBareDoi(doi);
  const res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(bareDoi)}`);
  if (!res.ok) return null;
  const json = await res.json() as { message?: Record<string, unknown> };
  const m = json.message;
  if (!m) return null;

  // The DOI record knows what it is, so the venue lands in the right field
  // first time. A conference paper fetched while the form still said Journal
  // used to put the proceedings name in Journal Name and stay a Journal,
  // leaving the type to be corrected by hand afterwards.
  const resolved = CROSSREF_TYPES[String(m.type ?? "")] ?? type;
  const venueName = Array.isArray(m["container-title"]) ? (m["container-title"] as string[])[0] : undefined;
  const dateParts = (m["published-print"] ?? m["published-online"] ?? m.issued) as { "date-parts"?: number[][] } | undefined;
  const [year, month] = dateParts?.["date-parts"]?.[0] ?? [];
  const authors = ((m.author as { given?: string; family?: string; affiliation?: { name?: string }[] }[] | undefined) ?? []).map(
    (a, i): PublicationAuthor => ({
      name: [a.given, a.family].filter(Boolean).join(" "),
      category: i === 0 ? "FIRST_AUTHOR" : "CO_AUTHOR",
      authorType: "FACULTY",
      isInternal: false,
      affiliationCollegeId: "OTHERS",
      affiliationCollegeName: a.affiliation?.[0]?.name ?? "",
    })
  );

  const patch: Partial<PublicationDetails> = {
    doi: (m.DOI as string | undefined) ?? bareDoi,
    ...((m.title as string[] | undefined)?.[0] ? { title: (m.title as string[])[0] } : {}),
    ...(m.publisher ? { publisherName: m.publisher as string } : {}),
    ...(resolved !== type ? { type: resolved } : {}),
    ...(venueName && resolved === "JOURNAL" ? { journalName: venueName } : {}),
    ...(venueName && resolved === "CONFERENCE" ? { conferenceName: venueName } : {}),
    ...(venueName && resolved === "BOOK_CHAPTER" ? { bookName: venueName } : {}),
    // Through the same formatter the field uses - a DOI lookup can hand back
    // an ISSN without its hyphen, which would prefill a value the form then
    // refuses to submit.
    ...((m.ISSN as string[] | undefined)?.[0] ? { issnNumber: formatIssn((m.ISSN as string[])[0]) } : {}),
    ...(crossrefIsbn(m) ? { isbnNumber: crossrefIsbn(m) } : {}),
    ...(year ? { monthYearOfPublication: `${year}-${String(month ?? 1).padStart(2, "0")}` } : {}),
    ...(m.URL ? { publishedPaperLink: m.URL as string } : {}),
    ...(authors.length > 0 ? { authors } : {}),
  };
  return patch;
}

// An ISSN is eight characters, always printed as two groups of four
// ("1234-5678"). The eighth is a check digit that can be X (its stand-in for
// 10), so digits alone would make one ISSN in eleven impossible to enter.
const ISSN_REGEX = /^\d{4}-\d{3}[\dX]$/;

// Normalises whatever was typed or pasted into that shape: anything that
// isn't part of an ISSN is dropped, an X anywhere but the last position is
// ignored, and the hyphen is inserted after the fourth character. Applied on
// every keystroke, so the stored value carries the hyphen however it was
// keyed - and backspacing past the hyphen still works, since "1234-" cleans
// back to "1234".
export function formatIssn(raw: string): string {
  let out = "";
  for (const ch of raw.toUpperCase().replace(/[^0-9X]/g, "")) {
    if (out.length >= 8) break;
    if (ch === "X" && out.length !== 7) continue;
    out += ch;
  }
  return out.length > 4 ? `${out.slice(0, 4)}-${out.slice(4)}` : out;
}

/**
 * Labels of every starred field that is still empty (or malformed), in form
 * order - the form's red asterisks and this list are the same set, so a
 * starred field can never be submitted blank. Empty = ready to submit.
 */
export function publicationMissingFields(details: PublicationDetails): string[] {
  const missing: string[] = [];
  const text = (v: string | undefined | null) => !!v && v.trim() !== "";
  const isBook = details.type === "TEXT_BOOK";

  if (details.title.trim().length < 2) missing.push(isBook ? "Title of the Book" : "Title of the Paper");
  if (!isBook) {
    if (!text(details.researchDomain)) missing.push("Research Domain");
    if (!details.sdgGoals || details.sdgGoals.length === 0) missing.push("SDG Mapped");
  }
  if (details.type === "JOURNAL") {
    if (!text(details.journalName)) missing.push("Name of the Journal");
    // Present AND well-formed - a half-typed "1234-56" is as unusable to
    // whoever verifies this record as an empty box.
    if (!ISSN_REGEX.test(details.issnNumber?.trim() ?? "")) missing.push("ISSN Number");
  }
  if (details.type === "CONFERENCE") {
    if (!text(details.conferenceName)) missing.push("Name of the Conference");
    if (!text(details.organizedBy)) missing.push("Organized By");
  }
  if (details.type === "BOOK_CHAPTER" && !text(details.bookName)) missing.push("Name of the Book");
  // ISBN: compulsory for Text Book, Conference and Book Chapter, and checked
  // as a real ISBN rather than accepted as any string of digits.
  if (checkIsbn(details.type, details.isbnNumber)) missing.push("ISBN Number");
  if (!isBook) {
    if (!text(details.publisherName)) missing.push("Name of the Publisher");
    if (INDEX_OPTIONS_BY_TYPE[details.type].length > 0 && (!details.indexedIn || details.indexedIn.length === 0)) missing.push("Indexed");
    if (details.type === "JOURNAL" && !details.quartile) missing.push("Quartile");
    if (details.type !== "BOOK_CHAPTER" && !text(details.monthYearOfPublication)) missing.push("Month & Year of Publication");
    if ((details.type === "JOURNAL" || details.type === "CONFERENCE") && !text(details.monthYearOfIndex)) missing.push("Month & Year of Index");
    // Scopus/WoS Link and Published Paper Link are compulsory for every type
    // except Text Book (which has its own separate "Provide link of the Book"
    // field instead - see providedBookLink).
    if (!text(details.scopusOrWosLink)) missing.push("Scopus/WoS Link of the Paper");
    if (!text(details.publishedPaperLink)) missing.push("Published Paper Link");
  }
  if (!text(details.citeAs)) missing.push("Cite the paper as");
  // An author that is not fully filled in used to be saved anyway and quietly
  // turned into an External author with a blank name (an Internal faculty with
  // no one picked) - so say which one is incomplete instead. A student's
  // registration number is optional.
  details.authors.forEach((a, i) => {
    const complete = a.isInternal && a.authorType === "FACULTY" ? !!a.facultyId?.trim() : !!a.name?.trim();
    if (!complete) missing.push(`Author ${i + 1} details`);
  });
  if (!isBook) {
    if (details.hasInternationalCollaboration === undefined) missing.push("Any International Collaboration?");
    if (details.hasIndustryCollaboration === undefined) missing.push("Any Industry Collaboration?");
  }
  return missing;
}

export function isPublicationDetailsValid(details: PublicationDetails): boolean {
  return publicationMissingFields(details).length === 0;
}

function emptyAuthor(): PublicationAuthor {
  return { name: "", category: "CO_AUTHOR", authorType: "FACULTY", affiliationCollegeName: "", isInternal: true };
}

function YesNoToggle({ value, onChange }: { value: boolean | undefined; onChange: (v: boolean) => void }) {
  return (
    <div className="flex gap-2">
      <Button type="button" size="sm" variant={value === true ? "default" : "outline"} onClick={() => onChange(true)}>Yes</Button>
      <Button type="button" size="sm" variant={value === false ? "default" : "outline"} onClick={() => onChange(false)}>No</Button>
    </div>
  );
}

function MultiCheckboxGroup<T extends string>({
  options, labels, urls, selected, onChange,
}: {
  options: T[];
  labels: Record<T, string>;
  urls?: Record<T, string>;
  selected: T[] | undefined;
  onChange: (next: T[]) => void;
}) {
  const set = new Set(selected ?? []);
  function toggle(opt: T) {
    const next = new Set(set);
    if (next.has(opt)) next.delete(opt); else next.add(opt);
    onChange(Array.from(next));
  }
  return (
    <div className="flex flex-wrap gap-3">
      {options.map((opt) => (
        <label key={opt} className="flex items-center gap-1.5 text-sm cursor-pointer">
          <Checkbox checked={set.has(opt)} onCheckedChange={() => toggle(opt)} />
          {labels[opt]}
          {urls?.[opt] && (
            <a
              href={urls[opt]} target="_blank" rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="text-xs text-primary hover:underline"
            >
              ({urls[opt]})
            </a>
          )}
        </label>
      ))}
    </div>
  );
}

function SdgPicker({ selected, onChange }: { selected: number[] | undefined; onChange: (next: number[]) => void }) {
  const set = new Set(selected ?? []);
  function toggle(goal: number) {
    const next = new Set(set);
    if (next.has(goal)) next.delete(goal); else next.add(goal);
    onChange(Array.from(next).sort((a, b) => a - b));
  }
  const summary = set.size === 0 ? "Select SDG(s)" : Array.from(set).sort((a, b) => a - b).map((g) => `SDG ${g}`).join(", ");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="w-full justify-start font-normal">
          <span className="truncate">{summary}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-2 max-h-72 overflow-y-auto" align="start">
        <div className="space-y-1">
          {SDG_GOALS.map((goal) => (
            <label key={goal} className="flex items-center gap-2 text-sm rounded px-1.5 py-1 hover:bg-muted cursor-pointer">
              <Checkbox checked={set.has(goal)} onCheckedChange={() => toggle(goal)} />
              <span className="text-muted-foreground w-14 shrink-0">SDG {goal}</span>
              <span>{SDG_NAMES[goal]}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface CollegeOption { id: string; name: string }

// Fetches once - shared by every author row rather than each row fetching
// its own copy.
function useCollegeOptions() {
  const [colleges, setColleges] = useState<CollegeOption[]>([]);
  useEffect(() => {
    fetch("/api/college/colleges-directory")
      .then((r) => r.json() as Promise<{ colleges?: CollegeOption[] }>)
      .then((d) => setColleges(d.colleges ?? []))
      .catch(() => setColleges([]));
  }, []);
  return colleges;
}

// Nature of Author is the first choice, and drives everything else:
// - Internal: only a Faculty ID is asked for - the name is looked up from
//   the real facultyMembers record (they're already in the college), not
//   retyped by hand. The server re-verifies this lookup on save.
// - External: Author Type + Name are entered by hand, then Affiliation is a
//   two-step pick - a college elsewhere in this same project (every OTHER
//   college than the submitter's own - excluded since picking your own
//   college would make you Internal, not External), or "Others" for a
//   college/university outside the project entirely (free-text name + country).
function AuthorFields({
  author, update, colleges, ownCollegeId,
}: {
  author: PublicationAuthor;
  update: (patch: Partial<PublicationAuthor>) => void;
  colleges: CollegeOption[];
  ownCollegeId: string;
}) {
  const otherColleges = colleges.filter((c) => c.id !== ownCollegeId);
  // The list only offers colleges of this college's own Main/Test category. An affiliation saved earlier for a college
  // that is no longer offered keeps showing (from its stored name) instead of turning blank - display only, never rewritten.
  const savedCollegeId = author.affiliationCollegeId;
  const selectableColleges =
    savedCollegeId && savedCollegeId !== OTHERS_COLLEGE_ID && savedCollegeId !== ownCollegeId && author.affiliationCollegeName && !otherColleges.some((c) => c.id === savedCollegeId)
      ? [...otherColleges, { id: savedCollegeId, name: author.affiliationCollegeName }]
      : otherColleges;
  const scope: "PROJECT" | "OTHERS" = author.affiliationCollegeId === OTHERS_COLLEGE_ID ? "OTHERS" : "PROJECT";
  // The name typed or fetched from the DOI while External. Switching to Internal clears the field (an internal name comes
  // from the faculty record), but the remembered name is offered to the picker as suggestions so it is not retyped.
  const [typedName, setTypedName] = useState("");

  function onAffiliationScopeChange(next: "PROJECT" | "OTHERS") {
    if (next === "OTHERS") {
      update({ affiliationCollegeId: OTHERS_COLLEGE_ID, affiliationCollegeName: "" });
    } else {
      update({ affiliationCollegeId: undefined, affiliationCollegeName: "", affiliationCountry: undefined });
    }
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label className="text-xs">Author Position</Label>
        <Select value={author.category} onValueChange={(v) => update({ category: v as AuthorCategory })}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(AUTHOR_CATEGORY_LABELS) as AuthorCategory[]).map((c) => <SelectItem key={c} value={c}>{AUTHOR_CATEGORY_LABELS[c]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Nature of Author</Label>
        <Select
          value={author.isInternal ? "INTERNAL" : "EXTERNAL"}
          onValueChange={(v) => {
            if (v === "INTERNAL" && author.name) setTypedName(author.name);
            update(
            v === "INTERNAL"
              ? { isInternal: true, name: "", facultyId: "", studentRegistrationNumber: "", authorType: "FACULTY", affiliationCollegeId: undefined, affiliationCollegeName: "", affiliationCountry: undefined }
              : { isInternal: false, name: "", facultyId: undefined, studentRegistrationNumber: undefined }
            );
          }}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="INTERNAL">Internal Author</SelectItem>
            <SelectItem value="EXTERNAL">External Author</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {author.isInternal ? (
        <>
          <div className="space-y-1.5">
            <Label className="text-xs">Author Type</Label>
            <Select
              value={author.authorType}
              onValueChange={(v) => update({ authorType: v as AuthorRoleType, name: "", facultyId: "", studentRegistrationNumber: "" })}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(AUTHOR_TYPE_LABELS) as AuthorRoleType[]).map((t) => <SelectItem key={t} value={t}>{AUTHOR_TYPE_LABELS[t]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {author.authorType === "FACULTY" ? (
            <InternalFacultyPicker
              facultyId={author.facultyId ?? ""}
              allowFormer
              hint={author.name || typedName}
              label={<>Faculty</>}
              onPick={(p) => update({ facultyId: p.facultyId, name: p.name })}
            />
          ) : (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs">Name of the Author</Label>
                <Input value={author.name} onChange={(e) => update({ name: e.target.value })} placeholder="Student name" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Student Registration Number <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <Input value={author.studentRegistrationNumber ?? ""} onChange={(e) => update({ studentRegistrationNumber: e.target.value })} />
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label className="text-xs">Name of the Author</Label>
            <Input value={author.name} onChange={(e) => update({ name: e.target.value })} placeholder="Author name" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Affiliation</Label>
            <Select value={scope} onValueChange={(v) => onAffiliationScopeChange(v as "PROJECT" | "OTHERS")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="PROJECT">SVES</SelectItem>
                <SelectItem value="OTHERS">Others</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {scope === "PROJECT" ? (
            <div className="space-y-1.5">
              <Label className="text-xs">College</Label>
              <Select
                value={author.affiliationCollegeId ?? ""}
                onValueChange={(id) => update({ affiliationCollegeId: id, affiliationCollegeName: otherColleges.find((c) => c.id === id)?.name ?? "" })}
              >
                <SelectTrigger><SelectValue placeholder="Select college" /></SelectTrigger>
                <SelectContent>
                  {selectableColleges.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs">Affiliation Name</Label>
                <Input value={author.affiliationCollegeName} onChange={(e) => update({ affiliationCollegeName: e.target.value })} placeholder="College/university name" />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Country</Label>
                <Input value={author.affiliationCountry ?? ""} onChange={(e) => update({ affiliationCountry: e.target.value })} placeholder="Country" />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

// The rich, type-specific field set shared by every place a publication is
// captured by hand - the self-submit dialog (src/components/faculty/
// PublicationsModuleView.tsx), R&D's own Add/Edit pages (src/app/(dashboard)/
// r-and-d/publications/new and [id]/edit). Fields-only - no Dialog/staff-
// picker chrome, no save/cancel buttons - each caller owns its own submit
// wiring around this.
/** The identifiers a save is judged on, or null while the pair is incomplete (nothing to compare). */
function pairKeyOf(v: Pick<PublicationDetails, "type" | "doi" | "isbnNumber" | "issnNumber">): string | null {
  return identityOf({ type: v.type, doi: v.doi, isbnNumber: v.isbnNumber, issnNumber: v.issnNumber })?.key ?? null;
}

export function PublicationDetailsForm({
  value, onChange, ownCollegeId, publicationId, onDuplicateChange,
}: {
  value: PublicationDetails;
  onChange: (next: PublicationDetails) => void;
  ownCollegeId: string;
  /** The record being edited, so it is not reported as a duplicate of itself. */
  publicationId?: string;
  /**
   * Told whether the DOI + ISBN / ISSN entered are already recorded (the message),
   * or null. The caller keeps Submit disabled while it is set; the server refuses
   * the save either way.
   */
  onDuplicateChange?: (message: string | null) => void;
}) {
  const colleges = useCollegeOptions();
  const [doiInput, setDoiInput] = useState("");
  const [doiFetchState, setDoiFetchState] = useState<"idle" | "loading" | "not-found">("idle");
  const [doiDuplicates, setDoiDuplicates] = useState<string[]>([]);
  // The latest lookup, so a slow answer for an earlier DOI is ignored.
  const doiLookup = useRef(0);

  // DOI first (above), then the DOI together with the ISBN / ISSN as they are
  // entered: only the two TOGETHER make a duplicate, so either one differing
  // (or still missing) leaves the form free to submit. The answer is kept with
  // the pair it was for, so an edit never shows the previous pair's result.
  const pairKey = pairKeyOf(value);
  const [pairCheck, setPairCheck] = useState<{ key: string; message: string | null } | null>(null);
  useEffect(() => {
    const key = pairKeyOf({ type: value.type, doi: value.doi, isbnNumber: value.isbnNumber, issnNumber: value.issnNumber });
    if (!key) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      let message: string | null = null;
      try {
        const params = new URLSearchParams({
          doi: toBareDoi(value.doi ?? ""), type: value.type,
          isbn: value.isbnNumber ?? "", issn: value.issnNumber ?? "",
          ...(publicationId ? { excludeId: publicationId } : {}),
        });
        const res = await fetch(`/api/college/publications/doi-check?${params}`);
        if (res.ok) message = ((await res.json()) as { duplicate?: string | null }).duplicate ?? null;
      } catch { /* best effort - the save checks again */ }
      if (!cancelled) setPairCheck({ key, message });
    }, 500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [value.type, value.doi, value.isbnNumber, value.issnNumber, publicationId]);
  const pairDuplicate = pairKey && pairCheck?.key === pairKey ? pairCheck.message : null;
  useEffect(() => { onDuplicateChange?.(pairDuplicate); }, [pairDuplicate, onDuplicateChange]);

  function set<K extends keyof PublicationDetails>(key: K, v: PublicationDetails[K]) {
    onChange({ ...value, [key]: v });
  }

  async function handleFetchDoi() {
    if (!doiInput.trim()) return;
    setDoiFetchState("loading");
    setDoiDuplicates([]);
    // Alongside Crossref, not after it: the warning also shows for a DOI
    // Crossref cannot resolve.
    const lookup = ++doiLookup.current;
    void fetchDoiWarnings(doiInput, publicationId).then((warnings) => {
      if (lookup === doiLookup.current) setDoiDuplicates(warnings);
    });
    try {
      const patch = await fetchDoiMetadata(doiInput, value.type);
      if (!patch) { setDoiFetchState("not-found"); return; }
      onChange({ ...value, ...patch });
      setDoiFetchState("idle");
    } catch {
      setDoiFetchState("not-found");
    }
  }

  function setType(type: PublicationType) {
    // Switching type clears the fields that belonged only to the PREVIOUS
    // type - venue names, ISSN/ISBN, quartile, the Text Book-only questions -
    // so a half-filled Journal field set can't leak into a Conference
    // submission. Everything that is true of the work whatever it appeared
    // in is carried over: wiping those too meant correcting the type of a
    // record just filled from a DOI threw away the DOI itself, the date, the
    // publisher, the links and the citation, and they had to be typed again.
    const {
      title, authors, internalAuthorsCount, externalAuthorsCount, researchDomain, sdgGoals,
      publisherName, indexedIn, impactFactor, monthYearOfPublication, monthYearOfIndex,
      scopusOrWosLink, publishedPaperLink, doi, citeAs,
      hasInternationalCollaboration, hasIndustryCollaboration,
    } = value;
    onChange({
      ...emptyPublicationDetails(),
      type,
      title, authors, internalAuthorsCount, externalAuthorsCount, researchDomain, sdgGoals,
      publisherName, indexedIn, impactFactor, monthYearOfPublication, monthYearOfIndex,
      scopusOrWosLink, publishedPaperLink, doi, citeAs,
      hasInternationalCollaboration, hasIndustryCollaboration,
    });
  }

  const internalCount = value.authors.filter((a) => a.isInternal).length;
  const externalCount = value.authors.length - internalCount;

  function updateAuthor(index: number, patch: Partial<PublicationAuthor>) {
    const next = [...value.authors];
    next[index] = { ...next[index], ...patch };
    set("authors", next);
  }
  function removeAuthor(index: number) {
    set("authors", value.authors.filter((_, i) => i !== index));
  }
  function addAuthor() {
    set("authors", [...value.authors, emptyAuthor()]);
  }

  // One ISBN field wherever an ISBN belongs. It was three `type="number"`
  // inputs, which could not accept the hyphens an ISBN is written with and
  // would drop the leading zero off an ISBN-10 like 0-306-40615-2 - the same
  // trap the ISSN field above already documents. Whatever grouping is typed is
  // kept as typed; only the checksum decides.
  const isbnError = checkIsbn(value.type, value.isbnNumber);
  const isbnField = (
    <div className="space-y-1.5">
      <Label>ISBN Number {isIsbnRequired(value.type) && <RequiredMark required />}</Label>
      <Input
        value={value.isbnNumber ?? ""}
        onChange={(e) => set("isbnNumber", e.target.value)}
        placeholder="978-0-306-40615-7"
        aria-invalid={!!value.isbnNumber?.trim() && !!isbnError}
      />
      {!!value.isbnNumber?.trim() && !!isbnError && <p className="text-xs text-destructive">{isbnError}</p>}
      {!value.isbnNumber?.trim() && !isIsbnRequired(value.type) && (
        <p className="text-xs text-muted-foreground">Optional.</p>
      )}
    </div>
  );

  const hasResearchDomainAndSdg = value.type !== "TEXT_BOOK";
  const hasCollaborationFields = value.type !== "TEXT_BOOK";
  const indexOptions = INDEX_OPTIONS_BY_TYPE[value.type];

  return (
    <div className="space-y-5">
      {value.type !== "TEXT_BOOK" && (
        <div className="space-y-1.5 rounded-lg border bg-muted/20 p-3">
          <Label>Fetch details from DOI</Label>
          <div className="flex gap-2">
            <Input
              value={doiInput}
              onChange={(e) => { setDoiInput(e.target.value); doiLookup.current++; setDoiDuplicates([]); }}
              placeholder="10.nnnnnnn/example (bare DOI, not the full link)"
            />
            <Button type="button" variant="outline" onClick={() => void handleFetchDoi()} loading={doiFetchState === "loading"}>
              Fetch
            </Button>
          </div>
          {doiFetchState === "not-found" && <p className="text-xs text-destructive">Unable to fetch details for that DOI</p>}
          {doiDuplicates.length > 0 && (
            <div role="alert" className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <div className="space-y-0.5">
                <p className="font-medium">Possible Duplicate</p>
                {doiDuplicates.map((w) => <p key={w}>{w}</p>)}
              </div>
            </div>
          )}
        </div>
      )}
      {pairDuplicate && (
        <div role="alert" className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <div className="space-y-0.5">
            <p className="font-medium">Already Recorded</p>
            <p>{pairDuplicate}</p>
            <p>This can be submitted once the DOI, or the ISBN / ISSN, is different.</p>
          </div>
        </div>
      )}
    <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2">
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Label>Type of Publication <RequiredMark required /></Label>
        <Select value={value.type} onValueChange={(v) => setType(v as PublicationType)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {(Object.keys(PUBLICATION_TYPE_LABELS) as PublicationType[]).map((t) => <SelectItem key={t} value={t}>{PUBLICATION_TYPE_LABELS[t]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label>{value.type === "TEXT_BOOK" ? "Title of the Book" : "Title of the Paper"} <RequiredMark required /></Label>
        <Input value={value.title} onChange={(e) => set("title", e.target.value)} placeholder="Title" />
      </div>

      {hasResearchDomainAndSdg && (
        <>
          <div className="space-y-1.5">
            <Label>Research Domain <RequiredMark required /></Label>
            <Input value={value.researchDomain ?? ""} onChange={(e) => set("researchDomain", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>SDG Mapped <RequiredMark required /></Label>
            <SdgPicker selected={value.sdgGoals} onChange={(v) => set("sdgGoals", v)} />
          </div>
        </>
      )}

      {value.type === "JOURNAL" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Name of the Journal <RequiredMark required /></Label>
            <Input value={value.journalName ?? ""} onChange={(e) => set("journalName", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>ISSN Number <RequiredMark required /></Label>
            {/* Text, not number: an ISSN carries a hyphen, and a number input
                would also strip the leading zero off one like 0028-0836. */}
            <Input
              value={value.issnNumber ?? ""}
              onChange={(e) => set("issnNumber", formatIssn(e.target.value))}
              placeholder="1234-5678"
              inputMode="numeric"
              maxLength={9}
              aria-invalid={!!value.issnNumber && !ISSN_REGEX.test(value.issnNumber)}
            />
            {!!value.issnNumber && !ISSN_REGEX.test(value.issnNumber) && (
              <p className="text-xs text-destructive">Enter all 8 digits, e.g. 1234-5678.</p>
            )}
          </div>
        </div>
      )}

      {value.type === "CONFERENCE" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Name of the Conference <RequiredMark required /></Label>
            <Input value={value.conferenceName ?? ""} onChange={(e) => set("conferenceName", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Organized By <RequiredMark required /></Label>
            <Input value={value.organizedBy ?? ""} onChange={(e) => set("organizedBy", e.target.value)} />
          </div>
          <div className="sm:col-span-2">{isbnField}</div>
        </div>
      )}

      {value.type === "BOOK_CHAPTER" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Name of the Book <RequiredMark required /></Label>
            <Input value={value.bookName ?? ""} onChange={(e) => set("bookName", e.target.value)} />
          </div>
          {isbnField}
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Is this extension of Conference?</Label>
            <YesNoToggle value={value.isExtensionOfConference} onChange={(v) => set("isExtensionOfConference", v)} />
          </div>
        </div>
      )}

      {value.type === "TEXT_BOOK" && isbnField}

      <div className="space-y-1.5">
        <Label>Name of the Publisher {value.type !== "TEXT_BOOK" && <RequiredMark required />}</Label>
        <Input value={value.publisherName ?? ""} onChange={(e) => set("publisherName", e.target.value)} />
      </div>

      {value.type === "TEXT_BOOK" && (
        <div className="space-y-1.5">
          <Label>Is the Publisher listed in the R&amp;D policy Annexure?</Label>
          <YesNoToggle value={value.isPublisherInRnDPolicyAnnexure} onChange={(v) => set("isPublisherInRnDPolicyAnnexure", v)} />
        </div>
      )}

      {indexOptions.length > 0 && (
        <div className="space-y-1.5">
          <Label>Indexed <RequiredMark required /></Label>
          <MultiCheckboxGroup options={indexOptions} labels={INDEX_LABELS} urls={INDEX_REFERENCE_URLS} selected={value.indexedIn} onChange={(v) => set("indexedIn", v)} />
        </div>
      )}

      {value.type === "JOURNAL" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>
              Quartile <RequiredMark required />{" "}
              <a href={QUARTILE_REFERENCE_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-normal text-primary hover:underline">({QUARTILE_REFERENCE_URL})</a>
            </Label>
            <Select value={value.quartile ?? ""} onValueChange={(v) => set("quartile", v as PublicationQuartile)}>
              <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent>
                {QUARTILE_OPTIONS.map((q) => <SelectItem key={q} value={q}>{q}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>
              Impact Factor{" "}
              <a href={IMPACT_FACTOR_REFERENCE_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-normal text-primary hover:underline">({IMPACT_FACTOR_REFERENCE_URL})</a>
            </Label>
            <Input type="number" step="0.01" value={value.impactFactor ?? ""} onChange={(e) => set("impactFactor", e.target.value)} />
          </div>
        </div>
      )}

    </div>
    <div className="space-y-5">
      <div className="space-y-3 rounded-lg border p-3">
        <div className="flex items-center justify-between">
          <Label>Authors</Label>
          <span className="text-xs text-muted-foreground">{internalCount} Internal &middot; {externalCount} External</span>
        </div>
        {value.authors.length === 0 && <p className="text-xs text-muted-foreground">No authors added yet.</p>}
        {value.authors.map((author, i) => (
          <div key={i} className="space-y-2 rounded-md border bg-muted/20 p-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Author {i + 1}</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => removeAuthor(i)}>
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </Button>
            </div>
            <AuthorFields
              author={author}
              update={(patch) => updateAuthor(i, patch)}
              colleges={colleges}
              ownCollegeId={ownCollegeId}
            />
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={addAuthor}>Add Author</Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Month &amp; Year of Publication {value.type !== "BOOK_CHAPTER" && value.type !== "TEXT_BOOK" && <RequiredMark required />}</Label>
          <Input type="month" value={value.monthYearOfPublication ?? ""} onChange={(e) => set("monthYearOfPublication", e.target.value)} />
        </div>
        {(value.type === "JOURNAL" || value.type === "CONFERENCE") && (
          <div className="space-y-1.5">
            <Label>Month &amp; Year of Index <RequiredMark required /></Label>
            <Input type="month" value={value.monthYearOfIndex ?? ""} onChange={(e) => set("monthYearOfIndex", e.target.value)} />
          </div>
        )}
      </div>

      {value.type !== "TEXT_BOOK" && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Scopus/WoS Link of the Paper <RequiredMark required /></Label>
            <Input value={value.scopusOrWosLink ?? ""} onChange={(e) => set("scopusOrWosLink", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Published Paper Link <RequiredMark required /></Label>
            <Input value={value.publishedPaperLink ?? ""} onChange={(e) => set("publishedPaperLink", e.target.value)} />
          </div>
        </div>
      )}

      {value.type === "TEXT_BOOK" && (
        <div className="space-y-1.5">
          <Label>Provide link of the Book</Label>
          <Input value={value.providedBookLink ?? ""} onChange={(e) => set("providedBookLink", e.target.value)} />
        </div>
      )}

      <div className="space-y-1.5">
        <Label>DoI</Label>
        <Input value={value.doi ?? ""} onChange={(e) => set("doi", e.target.value)} />
      </div>

      <div className="space-y-1.5">
        <Label>Cite the paper as <RequiredMark required /></Label>
        <Textarea
          value={value.citeAs ?? ""}
          onChange={(e) => set("citeAs", e.target.value)}
          placeholder="Author details, title of the paper, name of the journal/conference/book, Vol., Issue, PP, Year, DoI"
          rows={2}
        />
      </div>

      {hasCollaborationFields && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Any International Collaboration? <RequiredMark required /></Label>
            <YesNoToggle value={value.hasInternationalCollaboration} onChange={(v) => set("hasInternationalCollaboration", v)} />
          </div>
          <div className="space-y-1.5">
            <Label>Any Industry Collaboration? <RequiredMark required /></Label>
            <YesNoToggle value={value.hasIndustryCollaboration} onChange={(v) => set("hasIndustryCollaboration", v)} />
          </div>
        </div>
      )}
    </div>
    </div>
    </div>
  );
}
