// Where university leadership who belong to no academic department are filed (Vice Chancellor, Pro Vice Chancellor, Registrar).
// Not a department document: only the college-level Add Faculty, Import and Staff Profiles screens offer it, and it is kept as
// the person's `department` name. Having no HOD, their leave and permissions go to the Principal.
export const UNIVERSITY_ADMINISTRATION = { id: "university-administration", name: "University Administration", code: "UA" } as const;
