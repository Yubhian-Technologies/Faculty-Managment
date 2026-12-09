import { describe, expect, it } from "vitest";
import { collegeReceiptCode, nextReceipt, receiptNumber } from "./settle";

describe("fee receipt numbers", () => {
  const dec = new Date("2026-12-08T10:00:00+05:30");
  it("college / FR / yy / mm / 4-digit number", () => {
    expect(receiptNumber("VWU", dec, 1)).toBe("VWU/FR/26/12/0001");
    expect(receiptNumber("VIT", new Date("2027-01-01T00:10:00+05:30"), 23)).toBe("VIT/FR/27/01/0023");
  });
  it("college code: its own, else the initials of its name", () => {
    expect(collegeReceiptCode({ name: "VISHNU WOMEN'S UNIVERSITY" })).toBe("VWU");
    expect(collegeReceiptCode({ name: "VISHNU INSTITUTE OF TECHNOLOGY" })).toBe("VIT");
    expect(collegeReceiptCode({ name: "VISHNU INSTITUTE OF TECHNOLOGY", code: "vitb" })).toBe("VITB");
  });
  it("runs on within a month and starts again at 1 in a new month", () => {
    const c = { name: "VISHNU WOMEN'S UNIVERSITY" };
    expect(nextReceipt({ month: "2026-12", next: 5 }, c, dec)).toEqual({ receiptNo: "VWU/FR/26/12/0005", counter: { month: "2026-12", next: 6 } });
    expect(nextReceipt({ month: "2026-11", next: 40 }, c, dec).receiptNo).toBe("VWU/FR/26/12/0001");
    expect(nextReceipt({ next: 2 }, c, dec).receiptNo).toBe("VWU/FR/26/12/0001"); // the old series kept no month
    expect(nextReceipt(undefined, c, dec).counter).toEqual({ month: "2026-12", next: 2 });
  });
});
