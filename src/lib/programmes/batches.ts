import { PROGRAMME_BATCH, type ProgrammePeriod } from "./rules";
import type { ProgrammeClassDoc } from "./server";

// A Honors / Minor class can be split into batches ("1", "2", ...), each with its own faculty, weekly periods and
// students (the enrolments tagged with the batch). Batch 1 lives in the class record's top fields - exactly where every
// class has always kept its faculty and periods - so a class that was never split is stored and read as before; batches
// 2 and up live under `batches`. Pure.

/** One batch of a class: its own faculty and weekly periods. */
export interface ProgrammeBatchPlan { facultyId?: string; facultyName?: string; periods?: ProgrammePeriod[] }

/** Every batch's plan, batch 1 first. A class that was never split has just batch "1". */
export function batchPlans(klass: ProgrammeClassDoc | undefined): Record<string, ProgrammeBatchPlan> {
  const out: Record<string, ProgrammeBatchPlan> = {};
  for (const [b, plan] of Object.entries(klass?.batches ?? {})) if (b !== PROGRAMME_BATCH) out[b] = plan;
  return { [PROGRAMME_BATCH]: { facultyId: klass?.facultyId ?? "", facultyName: klass?.facultyName ?? "", periods: klass?.periods ?? [] }, ...out };
}

export const sortedBatches = (ids: Iterable<string>): string[] => [...new Set(ids)].sort((a, b) => Number(a) - Number(b));

/** The class record with one batch's plan replaced (batch 1 in the top fields, the others under `batches`). */
export function withBatchPlan(klass: ProgrammeClassDoc, batch: string, plan: ProgrammeBatchPlan): ProgrammeClassDoc {
  if (batch === PROGRAMME_BATCH) return { ...klass, facultyId: plan.facultyId ?? "", facultyName: plan.facultyName ?? "", periods: plan.periods ?? [] };
  return { ...klass, batches: { ...(klass.batches ?? {}), [batch]: plan } };
}
