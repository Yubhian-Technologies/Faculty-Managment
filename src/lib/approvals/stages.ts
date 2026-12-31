import type { StageId } from "./types";

// An "either / or" step: one stage id that names several approvers, any one of whom may decide it
// ("CLASS_INCHARGE+MENTOR"). A plain stage id is a step with one approver, so stored routes are unchanged.

export const EITHER = "+";

export const stageOptions = (stage: StageId): StageId[] => stage.split(EITHER);
export const joinStage = (options: readonly StageId[]): StageId => options.join(EITHER);
/** Every approver named anywhere in a route. */
export const chainMembers = (chain: readonly StageId[]): StageId[] => chain.flatMap(stageOptions);
