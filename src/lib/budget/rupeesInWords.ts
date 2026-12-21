const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];

const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seven".replace("Seven", "Seventy"),
  "Eighty",
  "Ninety",
];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
}

function threeDigits(n: number): string {
  if (n < 100) return twoDigits(n);
  return ONES[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + twoDigits(n % 100) : "");
}

function intToIndianWords(n: number): string {
  if (n === 0) return "Zero";
  let rem = Math.floor(Math.abs(n));
  const parts: string[] = [];

  const crore = Math.floor(rem / 10000000);
  if (crore > 0) {
    parts.push(`${intToIndianWords(crore)} Crore`);
    rem %= 10000000;
  }
  const lakh = Math.floor(rem / 100000);
  if (lakh > 0) {
    parts.push(`${twoDigits(lakh)} Lakh`);
    rem %= 100000;
  }
  const thousand = Math.floor(rem / 1000);
  if (thousand > 0) {
    parts.push(`${twoDigits(thousand)} Thousand`);
    rem %= 1000;
  }
  if (rem > 0) {
    parts.push(threeDigits(rem));
  }
  return parts.join(" ").trim();
}

export function numberToIndianRupeesWords(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "Rupees Zero Only";
  const rounded = Math.round(amount * 100) / 100;
  const rupees = Math.floor(rounded);
  const paise = Math.round((rounded - rupees) * 100);
  const base = `Rupees ${intToIndianWords(rupees)}`;
  return paise > 0 ? `${base} and ${twoDigits(paise)} Paise Only` : `${base} Only`;
}
