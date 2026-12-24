import { describe, expect, it } from "vitest";
import {
  DocumentInputError, canDo, changedFields, cleanBlocks, cleanDocumentInput, cleanRecipients, emptyRecipients, nextStatus, recipientLabels, recipientLines, submitProblems,
} from "./rules";

const base = { kind: "CIRCULAR", title: "Holiday", date: "2026-12-18", refNo: "VWU/CIR/2026-27/001", source: "Government order", senderRole: "PRINCIPAL", blocks: [{ type: "paragraph", text: "Hello" }], signatory: { name: "A", designation: "Principal" }, to: { roles: ["HOD"] } };

describe("cleanBlocks", () => {
  it("makes every table row the same width and caps size", () => {
    const [t] = cleanBlocks([{ type: "table", rows: [["a", "b", "c"], ["d"]] }]);
    expect(t.type === "table" && t.rows).toEqual([["a", "b", "c"], ["d", "", ""]]);
    expect(() => cleanBlocks([{ type: "table", rows: [Array(13).fill("x")] }])).toThrow(DocumentInputError);
    expect(() => cleanBlocks(Array(61).fill({ type: "paragraph", text: "x" }))).toThrow(DocumentInputError);
  });
  it("refuses an image that is not in our storage and unknown types", () => {
    expect(() => cleanBlocks([{ type: "image", url: "https://evil.example/x.png" }])).toThrow(DocumentInputError);
    expect(() => cleanBlocks([{ type: "script" }])).toThrow(DocumentInputError);
  });
  it("gives duplicate ids new ones", () => {
    const out = cleanBlocks([{ id: "x", type: "paragraph", text: "a" }, { id: "x", type: "paragraph", text: "b" }]);
    expect(out[0].id).not.toBe(out[1].id);
  });
});

describe("cleanDocumentInput", () => {
  it("accepts a circular and needs a title and date", () => {
    expect(cleanDocumentInput(base).title).toBe("Holiday");
    expect(() => cleanDocumentInput({ ...base, title: "" })).toThrow(/title/);
    expect(() => cleanDocumentInput({ ...base, date: "18/12/2026" })).toThrow(/date/);
    expect(() => cleanDocumentInput({ ...base, kind: "MEMO" })).toThrow(/type/);
  });
  it("a letter takes its title from the subject", () => {
    const d = cleanDocumentInput({ ...base, kind: "LETTER", title: "", letter: { subject: "Request", to: "The Director", salutation: "Sir," } });
    expect(d.title).toBe("Request");
  });
});

describe("submitProblems", () => {
  it("lists what is missing", () => {
    const d = cleanDocumentInput({ ...base, blocks: [], signatory: {}, to: {} });
    expect(submitProblems(d)).toHaveLength(3);
    expect(submitProblems(cleanDocumentInput({ ...base, refNo: "" }))).toEqual(["Enter the Ref. No."]);
    expect(submitProblems(cleanDocumentInput(base))).toEqual([]);
  });
});

describe("status machine", () => {
  it("only moves the allowed ways", () => {
    expect(canDo("DRAFT", "SUBMIT")).toBe(true);
    expect(canDo("PUBLISHED", "EDIT")).toBe(false);
    expect(canDo("PENDING_APPROVAL", "APPROVE")).toBe(true);
    expect(canDo("DRAFT", "PUBLISH")).toBe(false);
    expect(canDo("APPROVED", "WITHDRAW_FROM_APPROVAL")).toBe(true);
    expect(canDo("PUBLISHED", "WITHDRAW_FROM_APPROVAL")).toBe(false);
    expect(nextStatus("APPROVE")).toBe("APPROVED");
  });
});

describe("recipients", () => {
  it("cleans and prints labels", () => {
    const spec = cleanRecipients({ roles: ["HOD"], students: { enabled: true, years: [2, 1, 99], residence: "HOSTELLER", departments: ["CSE"] }, staff: { kind: "SUPPORTING", supportingCategory: "TECHNICAL" }, extraLabels: ["Registrar"] });
    expect(spec.students.years).toEqual([1, 2]);
    expect(recipientLabels(spec, (r) => r === "HOD" ? "HODs" : r)).toEqual(["HODs", "All I, II Year Hostel Students of CSE", "Technical Staff", "Registrar"]);
    expect(recipientLabels(emptyRecipients(), (r) => r)).toEqual([]);
    expect(emptyRecipients().layout).toBe("INLINE");
    expect(recipientLabels(cleanRecipients({ roles: ["HOD", "PRINCIPAL"], extraLabels: ["Registrar"], order: ["Registrar", "PRINCIPAL"] }), (r) => r)).toEqual(["Registrar", "PRINCIPAL", "HOD"]);
    const L = ["A", "B", "C", "D"];
    expect(recipientLines(L, { layout: "INLINE" })).toEqual([L]);
    expect(recipientLines(L, { layout: "STACKED" })).toEqual([["A"], ["B"], ["C"], ["D"]]);
    expect(recipientLines(L, { joined: ["D"] })).toEqual([["A"], ["B"], ["C", "D"]]);
    expect(cleanRecipients({ joined: ["B"] }).joined).toEqual(["B"]);
    expect(cleanRecipients({}).joined).toBeUndefined();
    const mixed = cleanRecipients({ staff: { kind: "ALL", teachingRoles: ["HOD", "PRINCIPAL", "VICE_PRINCIPAL"], departments: ["CSE"], supportingCategory: "ALL" } });
    expect(recipientLabels(mixed, (r) => r)).toEqual(["PRINCIPAL", "VICE_PRINCIPAL", "HOD - CSE", "All Non-Teaching Staff - CSE"]);
    expect(cleanRecipients({ layout: "STACKED" }).layout).toBe("STACKED");
    expect(cleanRecipients({ layout: "weird" }).layout).toBe("INLINE");
  });

  it("an Other document keeps its typed name and needs one to be sent", () => {
    const d = cleanDocumentInput({ ...base, kind: "OTHER", kindLabel: "  Office Order  " });
    expect(d.kindLabel).toBe("Office Order");
    expect(submitProblems({ ...d, kindLabel: "" })).toContain("Enter the document type name.");
  });

  it("needs a sender, and reports what a sender changed", () => {
    const d = cleanDocumentInput(base);
    expect(submitProblems({ ...d, senderRole: "" })).toContain("Choose who is sending the document.");
    expect(cleanDocumentInput({ ...base, senderRole: "HOD" }).senderRole).toBe("");
    const edited = cleanDocumentInput({ ...base, title: "Holiday 2", blocks: [{ type: "paragraph", text: "Changed" }] });
    expect(changedFields(d as never, edited)).toEqual(["Title", "Content"]);
    expect(changedFields(d as never, d)).toEqual([]);
  });
});
