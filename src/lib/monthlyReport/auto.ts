import { dmy } from "@/lib/utils";
import { monthLabel } from "./rules";
import type { AutoPoint } from "@/types/monthlyReport";

// Pure side of the automatic points: records of one department -> report points for one month.
// Events go by their start date; publications by the date they were approved (a late approval
// then lands in a month not yet submitted). Client-safe; autoServer.ts loads the records.

export interface AutoInput {
  month: string; // YYYY-MM
  today: string; // YYYY-MM-DD (IST)
  department: string;
  publications: {
    id: string; ownerName: string; title: string; journalOrConference?: string; indexing?: string;
    publicationYear?: number; approvedOn: string; // YYYY-MM-DD (IST), "" if unknown
    /** false = the owner is another department's; ours is a co-author. */
    ownerInDepartment?: boolean;
  }[];
  events: {
    id: string; eventType?: "INTERNAL" | "EXTERNAL"; title: string; startDate: string; endDate: string;
    venue?: string; facultyName: string;
  }[];
  permissions: {
    id: string; categoryId: string; categoryLabel: string; title: string; venue?: string; fromDate: string; toDate: string;
    students: { name: string; rollNumber: string; year: number }[];
  }[];
  midTimetables: { id: string; courseName: string; year: number; semester: number; midNumber: number; dates: string[] }[];
  results: { id: string; courseName: string; year: number; semester: number; examType: string; examHeld: string; publishedOn: string }[];
  services: { id: string; ownerName: string; serviceType: string; title?: string; startDate?: string; endDate?: string }[];
  hackathons: { id: string; ownerName: string; eventTitle: string; startDate?: string; endDate?: string; venue?: string }[];
  faculty: {
    id: string; name: string; designation?: string;
    trainings: { typeLabel?: string; title: string; conducted: boolean; resourcePerson?: boolean; fromDate?: string; toDate?: string; place?: string }[];
    awards: { title: string; agency?: string; date?: string }[];
  }[];
}

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

function period(from: string, to?: string): string {
  return !to || to === from ? `on ${dmy(from)}` : `from ${dmy(from)} to ${dmy(to)}`;
}

const atVenue = (venue?: string) => (venue?.trim() ? ` at ${venue.trim()}` : "");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** "II B.Tech. I Semester" - the semester is shown within its year. */
function classLabel(courseName: string, year: number, semester: number): string {
  return `${ROMAN[year] ?? year} ${courseName} ${ROMAN[((semester - 1) % 2) + 1]} Semester`;
}

function studentList(students: AutoInput["permissions"][number]["students"]): string {
  const years = [...new Set(students.map((s) => s.year))].sort().map((y) => ROMAN[y] ?? y).join(", ");
  const names = students.length <= 5 ? ` (${students.map((s) => `${s.name}, ${s.rollNumber}`).join("; ")})` : "";
  return `${students.length} student${students.length === 1 ? "" : "s"} of ${years} year${names}`;
}

/** Which section a student permission belongs to; undefined = not reported. */
function permissionSection(categoryId: string): "internships" | "attended-students" | undefined {
  const group = categoryId.split(".")[0];
  if (group === "internship-training") return "internships";
  if (group === "external-participation" || group === "research-projects" || group === "clubs-activities") return "attended-students";
  return undefined;
}

export function buildAutoPoints(input: AutoInput): AutoPoint[] {
  const { month, today, department } = input;
  const inMonth = (date?: string) => !!date && date.slice(0, 7) === month;
  const reportYear = Number(month.slice(0, 4));
  const out: AutoPoint[] = [];
  // The same event entered in two places (an event request and a faculty profile) is one point.
  const seen = new Set<string>();
  const add = (sectionId: string, key: string, source: string, text: string, same?: string) => {
    if (same) {
      const k = `${sectionId}|${norm(same)}`;
      if (seen.has(k)) return;
      seen.add(k);
    }
    out.push({ key, sectionId, source, text });
  };

  for (const t of input.midTimetables) {
    const dates = [...t.dates].sort();
    if (!inMonth(dates[0])) continue;
    const last = dates[dates.length - 1];
    const verb = last < today ? "were conducted" : "are scheduled";
    add("examinations", `mid:${t.id}`, "Mid Timetable",
      `${classLabel(t.courseName, t.year, t.semester)} Mid-${t.midNumber} Examinations ${verb} ${period(dates[0], last)}.`);
  }
  for (const r of input.results) {
    if (!inMonth(r.publishedOn)) continue;
    const kind = r.examType.charAt(0) + r.examType.slice(1).toLowerCase();
    const held = /^\d{4}-\d{2}$/.test(r.examHeld) ? ` (examinations held in ${monthLabel(r.examHeld)})` : "";
    add("examinations", `result:${r.id}`, "Semester Results",
      `${classLabel(r.courseName, r.year, r.semester)} ${kind} results${held} were published on ${dmy(r.publishedOn)}.`,
      `${r.courseName}${r.year}${r.semester}${r.examType}${r.examHeld}`);
  }

  for (const p of input.publications) {
    // The year check keeps a bulk import of old papers out of the month it was imported in.
    if (!inMonth(p.approvedOn) || (p.publicationYear ?? reportYear) < reportYear - 1) continue;
    const where = p.journalOrConference?.trim() ? ` in ${p.journalOrConference.trim()}` : "";
    const index = p.indexing?.trim() ? ` (${p.indexing.trim()})` : "";
    add("publications", `publication:${p.id}`, "R&D Publications",
      `${p.ownerName}${p.ownerInDepartment === false ? "" : `, ${department},`} has published a paper titled "${p.title}"${where}${index}.`, p.title);
  }

  for (const e of input.events) {
    if (!inMonth(e.startDate)) continue;
    const when = period(e.startDate, e.endDate);
    const same = `${e.title}${e.startDate}`;
    if (e.eventType === "INTERNAL") {
      add("organized", `event:${e.id}`, "Event Request",
        `The Department of ${department} organized "${e.title}" ${when}${atVenue(e.venue)}, coordinated by ${e.facultyName}.`, same);
    } else {
      add("attended-faculty", `event:${e.id}`, "Event Request",
        `${e.facultyName}, ${department}, attended "${e.title}" ${when}${atVenue(e.venue)}.`, `${same}${e.facultyName}`);
    }
  }

  for (const s of input.services) {
    if (!inMonth(s.startDate) || !s.title) continue;
    add("organized", `service:${s.id}`, "R&D Research Services",
      `The Department of ${department} organized a ${s.serviceType === "CONFERENCE" ? "conference" : "workshop"} on "${s.title}" ${period(s.startDate!, s.endDate)}, coordinated by ${s.ownerName}.`,
      `${s.title}${s.startDate}`);
  }
  for (const h of input.hackathons) {
    if (!inMonth(h.startDate)) continue;
    add("organized", `hackathon:${h.id}`, "R&D Hackathons",
      `The Department of ${department} organized "${h.eventTitle}" ${period(h.startDate!, h.endDate)}${atVenue(h.venue)}, coordinated by ${h.ownerName}.`,
      `${h.eventTitle}${h.startDate}`);
  }

  for (const f of input.faculty) {
    const who = [f.name, f.designation, department].filter(Boolean).join(", ");
    f.trainings.forEach((t, i) => {
      if (!inMonth(t.fromDate) || !t.title?.trim()) return;
      const kind = t.typeLabel ? `${t.typeLabel} ` : "";
      const same = `${t.title}${t.fromDate}`;
      if (t.conducted) {
        add("organized", `training:${f.id}:${i}`, "Faculty Profile",
          `The Department of ${department} organized a ${kind}titled "${t.title}" ${period(t.fromDate!, t.toDate)}${atVenue(t.place)}, conducted by ${f.name}.`, same);
      } else if (t.resourcePerson) {
        add("attended-faculty", `training:${f.id}:${i}`, "Faculty Profile",
          `${who}, was a resource person for a ${kind}titled "${t.title}" ${period(t.fromDate!, t.toDate)}${atVenue(t.place)}.`, `${same}${f.name}`);
      } else {
        add("attended-faculty", `training:${f.id}:${i}`, "Faculty Profile",
          `${who}, attended a ${kind}titled "${t.title}" ${period(t.fromDate!, t.toDate)}${atVenue(t.place)}.`, `${same}${f.name}`);
      }
    });
    f.awards.forEach((a, i) => {
      if (!inMonth(a.date) || !a.title?.trim()) return;
      const from = a.agency?.trim() ? ` from ${a.agency.trim()}` : "";
      add("faculty-awards", `award:${f.id}:${i}`, "Faculty Profile", `${who}, received "${a.title}"${from} on ${dmy(a.date)}.`);
    });
  }

  for (const p of input.permissions) {
    const section = permissionSection(p.categoryId);
    if (!section || !inMonth(p.fromDate) || !p.students.length) continue;
    const when = period(p.fromDate, p.toDate);
    const text = section === "internships"
      ? `${studentList(p.students)}: ${p.categoryLabel} "${p.title}"${atVenue(p.venue)} ${when}.`
      : `${studentList(p.students)}: participation in "${p.title}" (${p.categoryLabel})${atVenue(p.venue)} ${when}.`;
    add(section, `permission:${p.id}`, "Student Permission", text);
  }

  return out;
}
