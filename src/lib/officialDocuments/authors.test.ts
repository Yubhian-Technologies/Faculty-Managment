import { describe, expect, it } from "vitest";
import { authorRoleOf, authorRoleOfDocument, isAuthorOf } from "./roles";

describe("document authors", () => {
  it("picks the side a person writes for", () => {
    expect(authorRoleOf(["COLLEGE_OFFICE"])).toBe("COLLEGE_OFFICE");
    expect(authorRoleOf(["EXAM_CELL"])).toBe("EXAM_CELL");
    expect(authorRoleOf(["HOD"])).toBe("HOD");
    expect(authorRoleOf(["PRINCIPAL"])).toBeNull();
    expect(authorRoleOf(["HOD", "COLLEGE_OFFICE"])).toBe("COLLEGE_OFFICE");
  });
  it("older documents belong to the College Office", () => {
    expect(authorRoleOfDocument({})).toBe("COLLEGE_OFFICE");
    expect(isAuthorOf({}, ["COLLEGE_OFFICE"])).toBe(true);
    expect(isAuthorOf({}, ["EXAM_CELL"])).toBe(false);
    expect(isAuthorOf({}, ["HOD"], ["CSE"])).toBe(false);
  });
  it("each side works only on its own documents", () => {
    expect(isAuthorOf({ authorRole: "EXAM_CELL" }, ["EXAM_CELL"])).toBe(true);
    expect(isAuthorOf({ authorRole: "EXAM_CELL" }, ["COLLEGE_OFFICE"])).toBe(false);
  });
  it("an HOD works only on their own department's documents", () => {
    const doc = { authorRole: "HOD", authorDepartment: "CSE" };
    expect(isAuthorOf(doc, ["HOD"], ["CSE"])).toBe(true);
    expect(isAuthorOf(doc, ["HOD"], ["ECE"])).toBe(false);
    expect(isAuthorOf(doc, ["HOD"], [])).toBe(false);
    expect(isAuthorOf(doc, ["EXAM_CELL"], ["CSE"])).toBe(false);
  });
});
