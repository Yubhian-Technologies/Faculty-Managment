import { peekSectionCoreLazy, type SectionCore } from "@/lib/students/sectionCore";
import { peekSectionTodayLazy, peekSectionTodayMemo, type SectionToday } from "@/lib/students/sectionToday";
import type { Section } from "@/types";

// Which cached copy of a section's data GET student/me/today can use, found with lookups that never read Firestore and never load.
// Both entries are asked for AT THE SAME TIME - a miss on the first must not wait for the second (one timeout, not two) - except when
// this instance already holds a usable `sectionToday`, which needs no lookup at all. `sectionToday` wins when both exist. Only the
// entry that will be used is copied (revived); the other is dropped as it is.

export interface TodaySources {
  today: SectionToday | null;
  core: SectionCore | null;
}

export async function peekTodaySources(collegeId: string, section: Pick<Section, "courseId" | "year"> & { id: string }, day: string | null): Promise<TodaySources> {
  if (day && peekSectionTodayMemo(collegeId, section, day)) {
    const today = await peekSectionTodayLazy(collegeId, section, day); // answered from memory
    if (today) return { today: today(), core: null };
  }
  const [todayLazy, coreLazy] = await Promise.all([
    day ? peekSectionTodayLazy(collegeId, section, day) : Promise.resolve(null),
    peekSectionCoreLazy(collegeId, section),
  ]);
  if (todayLazy) return { today: todayLazy(), core: null };
  return { today: null, core: coreLazy ? coreLazy() : null };
}
