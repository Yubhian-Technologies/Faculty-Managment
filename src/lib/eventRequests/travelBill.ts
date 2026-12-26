import { z } from "zod";
import { NA, OTHER_EXPENSES, type LocalConveyanceLine, type Receipt, type TravelBill, type TravelJourney } from "./types";

// The Travelling Expenses Bill of an external event's closure. Pure: the browser and the server both use it, so the
// totals on screen are the totals that are saved.

const blankToNA = (max: number) => z.string().trim().max(max).optional().transform((v) => v || NA);
const amount = z.number().min(0).max(10_000_000).optional();

const proofUrl = z.string().trim().max(2000).optional().transform((v) => v || undefined);

/** The paper receipt filled in place of a bill. Its amount must be the line's own amount (checked with the line). */
export const receiptShape = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the receipt date"),
  amount: z.number().positive().max(100_000_000),
  towards: z.string().trim().min(1, "Enter what the receipt is towards").max(200),
  recipientName: z.string().trim().min(1, "Enter the name of the person who received the money").max(100),
});
const receipt = receiptShape.optional();

/** A receipt as typed in the form (no amount: it takes the line's amount), or undefined while it is not complete. */
export function receiptFrom(draft: { date: string; towards: string; recipientName: string } | undefined, amount: number | undefined): Receipt | undefined {
  if (!draft || !amount || amount <= 0) return undefined;
  const r = receiptShape.safeParse({ ...draft, amount });
  return r.success ? r.data : undefined;
}

const sameAmount = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** The fields alone (the preview uses this: it must still draw a bill whose proofs are not uploaded yet). */
export const travelBillShape = z.object({
  journeys: z.array(z.object({
    departureDate: blankToNA(10), departureTime: blankToNA(5), arrivalDate: blankToNA(10), arrivalTime: blankToNA(5),
    from: blankToNA(100), to: blankToNA(100), ticketDetails: blankToNA(300), fare: amount, proofUrl, receipt,
  })).max(20),
  placeOfStay: blankToNA(200),
  daysStayed: z.number().min(0).max(366).optional(),
  dailyAllowanceRate: amount,
  localConveyance: z.array(z.object({
    date: blankToNA(10), from: blankToNA(100), to: blankToNA(100), distance: blankToNA(50), mode: blankToNA(50), farePaid: amount, purpose: blankToNA(200),
  })).max(50),
  travellingIncidentals: amount, telephone: amount, postage: amount, stationery: amount, others: amount,
  stayProofUrl: proofUrl,
  stayReceipt: receipt,
  expenseReceipts: z.object({ travellingIncidentals: receipt, telephone: receipt, postage: receipt, stationery: receipt, others: receipt }).optional(),
  expenseProofs: z.object({ travellingIncidentals: proofUrl, telephone: proofUrl, postage: proofUrl, stationery: proofUrl, others: proofUrl }).optional(),
  certified: z.literal(true, { message: "Tick the certificate to confirm the bill" }),
});

/** Which bills are owed, by what has been entered: an amount makes its proof mandatory; no amount, no proof. */
export function proofsOwed(v: Pick<TravelBillInput, "daysStayed" | "dailyAllowanceRate">) {
  return {
    stay: (v.daysStayed ?? 0) * (v.dailyAllowanceRate ?? 0) > 0,
  };
}

/** Why a journey's times don't add up (arrival before departure), or null. Blank / N/A parts are not judged. */
export function journeyTimingProblem(j: { departureDate?: string; departureTime?: string; arrivalDate?: string; arrivalTime?: string }, n: number): string | null {
  const date = /^\d{4}-\d{2}-\d{2}$/, time = /^\d{2}:\d{2}$/;
  if (!j.departureDate || !j.arrivalDate || !date.test(j.departureDate) || !date.test(j.arrivalDate)) return null;
  if (j.arrivalDate < j.departureDate) return `Journey ${n}: the arrival date cannot be before the departure date.`;
  if (j.arrivalDate === j.departureDate && j.departureTime && j.arrivalTime && time.test(j.departureTime) && time.test(j.arrivalTime) && j.arrivalTime <= j.departureTime) {
    return `Journey ${n}: the arrival time must be after the departure time.`;
  }
  return null;
}

export const travelBillInputSchema = travelBillShape.superRefine((v, ctx) => {
  const owed = proofsOwed(v);
  v.journeys.forEach((j, i) => {
    const timing = journeyTimingProblem(j, i + 1);
    if (timing) ctx.addIssue({ code: "custom", message: timing, path: ["journeys", i, "arrivalTime"] });
    if ((j.fare ?? 0) > 0 && !j.proofUrl && !j.receipt) ctx.addIssue({ code: "custom", message: `Upload the ticket for journey ${i + 1}.`, path: ["journeys", i, "proofUrl"] });
    if (j.receipt && !sameAmount(j.receipt.amount, j.fare ?? 0)) ctx.addIssue({ code: "custom", message: `The receipt amount for journey ${i + 1} must match its fare.`, path: ["journeys", i, "receipt"] });
  });
  if (owed.stay && !v.stayProofUrl && !v.stayReceipt) ctx.addIssue({ code: "custom", message: "Upload the stay bills.", path: ["stayProofUrl"] });
  if (v.stayReceipt && !sameAmount(v.stayReceipt.amount, (v.daysStayed ?? 0) * (v.dailyAllowanceRate ?? 0))) ctx.addIssue({ code: "custom", message: "The receipt amount for the stay must match the D.A. / hotel amount.", path: ["stayReceipt"] });
  for (const [key, label] of OTHER_EXPENSES) {
    if ((v[key] ?? 0) > 0 && !v.expenseProofs?.[key] && !v.expenseReceipts?.[key]) ctx.addIssue({ code: "custom", message: `Upload the proof for ${label}.`, path: ["expenseProofs", key] });
    const r = v.expenseReceipts?.[key];
    if (r && !sameAmount(r.amount, v[key] ?? 0)) ctx.addIssue({ code: "custom", message: `The receipt amount for ${label} must match its amount.`, path: ["expenseReceipts", key] });
  }
});

export type TravelBillInput = z.infer<typeof travelBillInputSchema>;

const sum = (xs: (number | undefined)[]) => xs.reduce<number>((n, x) => n + (x ?? 0), 0);

/** The amounts at the right of the bill, worked out from the tables and the extra lines. */
export function travelExtract(i: Pick<TravelBillInput, "journeys" | "daysStayed" | "dailyAllowanceRate" | "localConveyance" | "travellingIncidentals" | "telephone" | "postage" | "stationery" | "others">): TravelBill["extract"] {
  const travellingExpenses = sum(i.journeys.map((j) => j.fare));
  const daOrHotel = (i.daysStayed ?? 0) * (i.dailyAllowanceRate ?? 0);
  const localConveyance = sum(i.localConveyance.map((l) => l.farePaid));
  const total = travellingExpenses + sum([i.travellingIncidentals, i.telephone, i.postage, i.stationery, i.others]) + daOrHotel + localConveyance;
  return { travellingExpenses, travellingIncidentals: i.travellingIncidentals, daOrHotel, localConveyance, telephone: i.telephone, postage: i.postage, stationery: i.stationery, others: i.others, total };
}

/** A journey / conveyance row with nothing typed in it is dropped rather than saved as a row of N/A. */
export const journeyIsBlank = (j: Partial<Record<keyof TravelJourney, unknown>>) =>
  !Object.entries(j).some(([, v]) => v !== undefined && String(v).trim() !== "" && v !== NA);
export const conveyanceIsBlank = (l: Partial<Record<keyof LocalConveyanceLine, string | number | undefined>>) =>
  !Object.entries(l).some(([, v]) => v !== undefined && String(v).trim() !== "" && v !== NA);

/** Builds the saved bill: the header comes from the request, the rest from the claimant's input. */
export function buildTravelBill(input: TravelBillInput, header: Pick<TravelBill, "collegeName" | "tourApprovedBy" | "claimantName" | "designation" | "purposeOfJourney" | "tourAdvance">): TravelBill {
  // A receipt stands in for the file: whichever was chosen last is the one kept.
  const journeys = input.journeys.filter((j) => !journeyIsBlank(j)).map((j) => (j.receipt ? { ...j, proofUrl: undefined } : j));
  const owedStay = (input.daysStayed ?? 0) * (input.dailyAllowanceRate ?? 0) > 0;
  const localConveyance = input.localConveyance.filter((l) => !conveyanceIsBlank(l));
  return {
    ...header,
    journeys, placeOfStay: input.placeOfStay, daysStayed: input.daysStayed, dailyAllowanceRate: input.dailyAllowanceRate,
    localConveyance,
    extract: travelExtract({ ...input, journeys, localConveyance }),
    stayProofUrl: input.stayReceipt ? undefined : input.stayProofUrl,
    stayReceipt: owedStay ? input.stayReceipt : undefined,
    // Only the lines that carry an amount keep a proof.
    expenseProofs: Object.fromEntries(OTHER_EXPENSES.filter(([k]) => (input[k] ?? 0) > 0 && input.expenseProofs?.[k] && !input.expenseReceipts?.[k]).map(([k]) => [k, input.expenseProofs![k]])),
    expenseReceipts: Object.fromEntries(OTHER_EXPENSES.filter(([k]) => (input[k] ?? 0) > 0 && input.expenseReceipts?.[k]).map(([k]) => [k, input.expenseReceipts![k]])),
    certified: true,
  };
}
