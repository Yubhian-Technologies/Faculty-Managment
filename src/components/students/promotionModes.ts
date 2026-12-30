// The two ways of promoting students (PromotionTab). Kept apart so pure list code can use them.
export const PROMOTION_MODES = ["semester", "year"] as const;
export type PromotionMode = (typeof PROMOTION_MODES)[number];
