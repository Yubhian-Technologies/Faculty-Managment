// The college's printed "ACKNOWLEDGEMENT" of original certificates received from a person who joined: heading,
// Dt., the sentence with the person's name / post / department / joining date, the certificates numbered 1-10
// (more lines if more were received) and the foot line Prepared by / Signature of the Staff / AO / head of the
// institution. A4 portrait, plain black on white, no logo - as on the printed form.

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const dmy = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
};

export function getDocumentAcknowledgementHTML({
  collegeName,
  place,
  candidateName,
  position,
  department,
  checkedDocs,
  verifiedByName,
  verifiedAt,
  joiningDate,
}: {
  collegeName: string;
  /** City printed after "::" (the printed form: "VISHNU WOMEN'S UNIVERSITY :: BHIMAVARAM"). */
  place?: string;
  candidateName: string;
  position: string;
  department: string;
  checkedDocs: Record<string, boolean>;
  verifiedByName: string;
  verifiedByRole?: string;
  verifiedAt: string;
  logoUrl?: string;
  /** ISO date the person joined; the form's "on dt." Falls back to the verification date. */
  joiningDate?: string;
}): string {
  const title = place && !collegeName.toLowerCase().includes(place.toLowerCase()) ? `${collegeName} :: ${place}` : collegeName;
  const head = /university/i.test(collegeName) ? "PRO VICE-CHANCELLOR" : "PRINCIPAL";
  const received = Object.entries(checkedDocs).filter(([, ok]) => ok).map(([doc]) => doc);
  const lines = Math.max(10, received.length);
  const list = Array.from({ length: lines }, (_, i) => `<div class="li"><span class="n">${i + 1}.</span><span>${esc(received[i])}</span></div>`).join("");
  const blank = (v: string, w: string) => `<span class="fill" style="min-width:${w}">${esc(v)}</span>`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #222; font-size: 15px; }
  .page { width: 210mm; min-height: 297mm; padding: 38mm 22mm 20mm; background: #fff; }
  .college { text-align: center; text-transform: uppercase; font-size: 14px; }
  .dt { text-align: right; margin-top: 12mm; }
  .title { text-align: center; margin-top: 3mm; font-size: 15px; }
  .para { margin-top: 8mm; line-height: 2.3; text-align: justify; }
  .fill { display: inline-block; border-bottom: 1px dotted #222; text-align: center; padding: 0 2mm; }
  .list { margin-top: 8mm; }
  .li { display: flex; min-height: 9mm; align-items: baseline; }
  .n { width: 10mm; flex: none; }
  .foot { display: flex; justify-content: space-between; margin-top: 38mm; }
</style>
</head>
<body>
<div class="page">
  <div class="college">${esc(title)}</div>
  <div class="dt">Dt. ${blank(dmy(verifiedAt), "40mm")}</div>
  <div class="title">ACKNOWLEDGEMENT</div>
  <div class="para">This is to acknowledge the receipt of the following original certificates from ${blank(candidateName, "120mm")} who joined this college as ${blank(position, "60mm")} in ${blank(department, "55mm")} Dept. on dt.${blank(dmy(joiningDate || verifiedAt), "50mm")}</div>
  <div class="list">${list}</div>
  <div class="foot"><span>Prepared by${verifiedByName ? `<br><span style="font-size:13px">${esc(verifiedByName)}</span>` : ""}</span><span>Signature of the Staff</span><span>AO</span><span>${head}</span></div>
</div>
</body>
</html>`;
}
