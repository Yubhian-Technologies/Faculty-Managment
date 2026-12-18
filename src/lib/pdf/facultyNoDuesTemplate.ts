import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { fetchCollegeLogoUrl, logoSrc } from "@/lib/pdf/logo";

// The college's printed staff "No Dues Certificate". Only the faculty member's own details are filled in; the dates,
// every clearance line and the Principal's signature are left blank to be completed by hand. A4 landscape, one page.

export interface FacultyNoDuesData {
  collegeName: string;
  logoUrl?: string;
  place: string;
  name: string;
  department: string;
  designation: string;
  email: string;
}

const CLEARANCES = ["Office", "Department", "Library", "Hostel Accounts", "Accounts", "Canteen", "Bank", "TEQIP"];

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function getFacultyNoDuesHTML(d: FacultyNoDuesData): string {
  const title = d.place && !d.collegeName.toLowerCase().includes(d.place.toLowerCase())
    ? `${d.collegeName} :: ${d.place}`
    : d.collegeName;
  const autonomous = !/university|autonomous/i.test(d.collegeName);
  const row = (label: string, value = "") =>
    `<div class="row"><span class="k">${label}</span><span class="colon">:</span><span class="v">${esc(value)}</span></div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>No Dues Certificate</title><style>
  @page { size: A4 landscape; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #2b4a8b; font-size: 18px; }
  .page { width: 297mm; padding: 20mm 20mm 16mm; background: #fff; }
  .head { position: relative; padding: 0 31mm; min-height: 24mm; text-align: center; font-weight: bold; }
  .logo { position: absolute; left: 0; top: 0; max-width: 27mm; max-height: 24mm; }
  .college { font-size: 21px; text-transform: uppercase; }
  .auto { font-size: 21px; margin-top: 1.5mm; }
  .titlerow { position: relative; margin-top: 1.5mm; }
  .form { font-size: 20px; }
  .topdate { position: absolute; left: 88%; top: 1mm; font-weight: normal; }
  .line { text-align: center; margin-top: 3.5mm; }
  .details { position: relative; margin-top: 10mm; }
  .email { position: absolute; left: 62%; top: 0; width: 38%; overflow-wrap: anywhere; }
  .row { display: flex; align-items: baseline; min-height: 10.5mm; }
  .k { width: 62mm; flex: none; }
  .colon { width: 7mm; flex: none; }
  .v { max-width: 85mm; color: #111; padding-right: 3mm; }
  .emailv { color: #111; }
  .sign { display: flex; justify-content: space-between; margin-top: 16mm; }
  .sign span:last-child { margin-right: 14%; }
  </style></head><body><div class="page">
  <div class="head">
    <img class="logo" src="${logoSrc(d.logoUrl)}" alt="College logo" />
    <div class="college">${esc(title)}</div>
    ${autonomous ? `<div class="auto">(AUTONOMOUS)</div>` : ""}
    <div class="titlerow"><span class="form">NO DUES CERTIFICATE</span><span class="topdate">Date :</span></div>
  </div>
  <div class="line">The following staff member has <b>&ldquo;NO DUES&rdquo;</b></div>
  <div class="details">
    <div class="email">E mail ID : <span class="emailv">${esc(d.email)}</span></div>
    ${row("Name", d.name)}
    ${row("Department", d.department)}
    ${row("Designation", d.designation)}
    ${CLEARANCES.map((c) => row(`&#10070; ${c}`)).join("")}
  </div>
  <div class="sign"><span>Date :</span><span>PRINCIPAL</span></div>
  </div></body></html>`;
}

export async function downloadFacultyNoDues(person: Omit<FacultyNoDuesData, "collegeName" | "place" | "logoUrl">): Promise<void> {
  const res = await fetch("/api/college/info", { cache: "no-store" });
  if (!res.ok) throw new Error("Unable to download the No Dues certificate.");
  const info = (await res.json()) as { name?: string; city?: string };
  const safe = person.name.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  await renderHtmlToPdf(
    getFacultyNoDuesHTML({ ...person, logoUrl: await fetchCollegeLogoUrl(), collegeName: info.name ?? "", place: info.city ?? "" }),
    `no-dues-certificate-${safe}.pdf`,
    { landscape: true, fitOnePage: true },
  );
}
