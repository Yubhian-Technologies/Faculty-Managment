import { describe, expect, it } from "vitest";
import { buildTravelBill, travelBillInputSchema } from "./travelBill";

const header = { collegeName: "VIT", tourApprovedBy: "HOD", claimantName: "A", designation: "N/A", purposeOfJourney: "FDP" };

describe("travel bill", () => {
  it("needs only the certificate; blank text becomes N/A", () => {
    expect(travelBillInputSchema.safeParse({ journeys: [], localConveyance: [], certified: false }).success).toBe(false);
    const input = travelBillInputSchema.parse({ journeys: [{ from: "Vizag", fare: 500, proofUrl: "https://t" }], localConveyance: [], certified: true });
    expect(input.journeys[0]).toMatchObject({ from: "Vizag", to: "N/A", ticketDetails: "N/A", departureDate: "N/A" });
    expect(input.placeOfStay).toBe("N/A");
  });
  it("needs a proof for every other expense that has an amount", () => {
    const base = { journeys: [], localConveyance: [], certified: true };
    expect(travelBillInputSchema.safeParse({ ...base, postage: 40 }).success).toBe(false);
    expect(travelBillInputSchema.safeParse({ ...base, postage: 0 }).success).toBe(true);
    expect(travelBillInputSchema.safeParse({ ...base, postage: 40, expenseProofs: { postage: "https://p" } }).success).toBe(true);
  });
  it("asks for a ticket per journey and the stay bills only when their amounts are entered", () => {
    const base = { journeys: [], localConveyance: [], certified: true };
    expect(travelBillInputSchema.safeParse({ ...base, journeys: [{ fare: 100 }] }).success).toBe(false);
    expect(travelBillInputSchema.safeParse({ ...base, journeys: [{}] }).success).toBe(true);
    expect(travelBillInputSchema.safeParse({ ...base, daysStayed: 2, dailyAllowanceRate: 300 }).success).toBe(false);
    expect(travelBillInputSchema.safeParse({ ...base, daysStayed: 2, dailyAllowanceRate: 300, stayProofUrl: "https://s" }).success).toBe(true);
    expect(travelBillInputSchema.safeParse({ ...base, localConveyance: [{ farePaid: 50 }] }).success).toBe(true); // auto / rickshaw: no bill
  });
  it("works out the extract and drops empty rows", () => {
    const input = travelBillInputSchema.parse({
      journeys: [{ fare: 500, proofUrl: "https://a" }, { fare: 300, proofUrl: "https://b" }, {}], daysStayed: 2, dailyAllowanceRate: 400,
      localConveyance: [{ farePaid: 100 }, {}], telephone: 50, stayProofUrl: "https://s", expenseProofs: { telephone: "https://p" }, certified: true,
    });
    const bill = buildTravelBill(input, header);
    expect(bill.journeys).toHaveLength(2);
    expect(bill.localConveyance).toHaveLength(1);
    expect(bill.expenseProofs).toEqual({ telephone: "https://p" });
    expect(bill.extract).toMatchObject({ travellingExpenses: 800, daOrHotel: 800, localConveyance: 100, total: 1750 });
  });
});
