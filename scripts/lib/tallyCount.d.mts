export function countSessions(
  sessions: readonly { subjectId: string; entries?: readonly { studentId: string; status: string | null }[] }[], studentId: string
): Map<string, { h: number; a: number }>;
