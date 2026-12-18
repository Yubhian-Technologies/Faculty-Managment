import type { TrainingParticipationRole } from "@/types";
import type { EventRequest } from "./types";

// Pure rules (safe to import from the browser) for how an event request maps onto the profile's training entry.
// They repeat what the profile form does (TrainingEntryFields.tsx, a client module).

export const usesWeeks = (type: string) => type === "MOOC" || type === "CERTIFICATION";
export const alwaysConducted = (type: string) => type === "PLACEMENT_TRAINING" || type === "ALUMNI_TALK";
export const hidesBeneficiaries = (role: TrainingParticipationRole | undefined, type: string) => role === "PARTICIPATED" || type === "MOOC";

/** Who the faculty member was in this program: what they chose (Participated / Conducted). A MOOC / certification has no role. */
export function roleOf(req: Pick<EventRequest, "payload">): TrainingParticipationRole | undefined {
  const type = req.payload.training?.type;
  if (!type || usesWeeks(type)) return undefined;
  if (alwaysConducted(type)) return "CONDUCTED";
  // A request raised before the choice was asked: Internal events were run by the faculty member, External ones attended.
  return req.payload.training?.participatedOrConducted ?? ((req.payload.eventType ?? "EXTERNAL") === "INTERNAL" ? "CONDUCTED" : "PARTICIPATED");
}
