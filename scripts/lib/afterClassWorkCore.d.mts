type Doc = { id: string; data: Record<string, unknown> & { date?: string; sectionId?: string; semester?: number; legs?: { sectionId: string; day: string; periodNumber: number; fromFacultyId: string }[] } };
export function lockIdOf(date: string, leg: { sectionId: string; day: string; periodNumber: number; fromFacultyId: string }): string;
export function planAfterClassWork(input: { cutoff: string; nextStart: string | null; semester: number; sectionIds: Set<string>; sessions: Doc[]; adjustments: Doc[] }): { sessions: Doc[]; adjustments: Doc[]; lockIds: string[] };
export function semesterWindow(list: { semester: number; start: string; classWorkStart?: string; classWorkEnd?: string; end: string }[], semester: number): { classWorkEnd: string; nextStart: string | null } | null;
