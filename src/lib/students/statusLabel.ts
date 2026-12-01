// How a student's standing reads on rosters and lists. A regular student placed after a detention reads "Repeating"
// (StudentRecord.detainedPlacedAt), so a class list shows who is repeating the year with this batch.
export function studentStatusLabel(s: { status?: string | null; detainedPlacedAt?: unknown; reinstatedAt?: unknown }): string {
  switch (s.status) {
    case "DETAINED": return "Detained";
    case "GRADUATED": return "Graduated";
    case "DISCONTINUED": return "Discontinued";
    default: return s.detainedPlacedAt ? "Repeating" : "Regular";
  }
}
