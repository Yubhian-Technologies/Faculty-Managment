import type { DocumentData, Firestore, Query, QueryDocumentSnapshot } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { APPROVAL_COLLECTION } from "@/lib/approvals/firestoreStore";
import { EVENT_REQUEST_KIND } from "@/lib/eventRequests/types";
import { PERMISSION_KIND } from "@/lib/studentPermissions/types";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { TRAINING_ENTRY_TYPE_LABELS } from "@/types/core";
import { buildAutoPoints, type AutoInput } from "./auto";
import type { AutoPoint } from "@/types/monthlyReport";

// Loads the records the automatic points are built from. Read only, one department and month.

function ist(v: unknown): string {
  const t = v as { toDate?: () => Date } | Date | string | undefined;
  if (!t) return "";
  const date = typeof t === "string" ? new Date(t) : t instanceof Date ? t : t.toDate?.();
  return date && !Number.isNaN(date.getTime()) ? istDateKey(date) : "";
}

/** `in` / `array-contains-any` accept 30 values. */
async function chunked(values: string[], query: (part: string[]) => Query): Promise<QueryDocumentSnapshot[]> {
  const parts: string[][] = [];
  for (let i = 0; i < values.length; i += 30) parts.push(values.slice(i, i + 30));
  return (await Promise.all(parts.map((p) => query(p).get()))).flatMap((s) => s.docs);
}

const approved = (d: DocumentData) => !d.status || d.status === "APPROVED";

export async function loadAutoPoints(
  db: Firestore, collegeId: string, department: { id: string; name: string }, month: string,
): Promise<AutoPoint[]> {
  const college = db.collection("colleges").doc(collegeId);
  const facultyDocs = (await college.collection("facultyMembers").where("department", "==", department.name).get()).docs;
  const uids = facultyDocs.map((d) => d.get("userUid") as string).filter(Boolean);
  const owned = (name: string) => chunked(uids, (p) => college.collection(name).where("uid", "in", p));
  // Single-field date range, so no composite index is needed; kind / status / department are checked here.
  const requests = (field: "payload.startDate" | "payload.fromDate") =>
    college.collection(APPROVAL_COLLECTION).where(field, ">=", `${month}-01`).where(field, "<=", `${month}-31`).get();

  const [pubsOwn, pubsCo, events, permissions, timetables, results, services, hackathons] = await Promise.all([
    owned("publications"),
    chunked(uids, (p) => college.collection("publications").where("internalAuthorUids", "array-contains-any", p)),
    requests("payload.startDate"),
    requests("payload.fromDate"),
    college.collection("midTimetables").where("branch", "==", department.name).get(),
    college.collection("semesterResultBatches").where("departmentId", "==", department.id).get(),
    owned("researchServices"),
    owned("hackathons"),
  ]);

  const approvedRequests = (snap: typeof events, kind: string) =>
    snap.docs.filter((d) => d.get("kind") === kind && d.get("status") === "APPROVED");

  const input: AutoInput = {
    month,
    today: istDateKey(),
    department: department.name,
    publications: [...new Map([...pubsOwn, ...pubsCo].map((d) => [d.id, d])).values()]
      .filter((d) => approved(d.data()))
      .map((d) => {
        const p = d.data();
        return {
          id: d.id, ownerName: p.ownerName ?? "", title: p.title ?? "", journalOrConference: p.journalOrConference,
          indexing: p.indexing, publicationYear: p.publicationYear, approvedOn: ist(p.reviewedAt ?? p.createdAt),
          ownerInDepartment: uids.includes(p.uid),
        };
      }),
    events: approvedRequests(events, EVENT_REQUEST_KIND)
      .filter((d) => d.get("payload.department") === department.name)
      .map((d) => ({ ...(d.get("payload") as Omit<AutoInput["events"][number], "id">), id: d.id })),
    permissions: approvedRequests(permissions, PERMISSION_KIND)
      .map((d) => {
        const p = d.get("payload") as Omit<AutoInput["permissions"][number], "id" | "students"> & { students?: (AutoInput["permissions"][number]["students"][number] & { department: string })[] };
        return { ...p, id: d.id, students: (p.students ?? []).filter((s) => s.department === department.name) };
      }),
    midTimetables: timetables.docs
      .filter((d) => d.get("status") === "PUBLISHED")
      .map((d) => {
        const t = d.data();
        return {
          id: d.id, courseName: t.courseName ?? "", year: t.year, semester: t.semester, midNumber: t.midNumber,
          dates: ((t.slots ?? []) as { date: string }[]).map((s) => s.date),
        };
      }),
    results: results.docs
      .filter((d) => d.get("status") === "PUBLISHED")
      .map((d) => {
        const r = d.data();
        return {
          id: d.id, courseName: r.courseName ?? "", year: r.year, semester: r.semester, examType: r.examType ?? "REGULAR",
          examHeld: r.examHeld ?? "", publishedOn: ist(r.publishedAt),
        };
      }),
    services: services
      .filter((d) => approved(d.data()) && d.get("organized") === "YES" && ["CONFERENCE", "WORKSHOP"].includes(d.get("serviceType")))
      .map((d) => ({ ...(d.data() as Omit<AutoInput["services"][number], "id">), id: d.id })),
    hackathons: hackathons
      .filter((d) => approved(d.data()))
      .map((d) => ({ ...(d.data() as Omit<AutoInput["hackathons"][number], "id">), id: d.id })),
    faculty: facultyDocs.map((d) => {
      const f = d.data();
      const profile = (normalizeAcademicProfile(f.academicProfile) ?? {}) as {
        fdpsWorkshopsMoocsCertifications?: { type?: string; titleOfTheProgram?: string; participatedOrConducted?: string; fromDate?: string; toDate?: string; place?: string }[];
        awardsRecognition?: { titleOfAward?: string; awardingAgencyBody?: string; dateOfAward?: string }[];
      };
      return {
        id: d.id,
        name: [f.honorific, f.legalName ?? f.name].filter(Boolean).join(" "),
        designation: f.designation,
        trainings: (profile.fdpsWorkshopsMoocsCertifications ?? []).map((t) => ({
          typeLabel: t.type && t.type !== "OTHER" ? TRAINING_ENTRY_TYPE_LABELS[t.type as keyof typeof TRAINING_ENTRY_TYPE_LABELS] : undefined,
          title: t.titleOfTheProgram ?? "", conducted: t.participatedOrConducted === "CONDUCTED", resourcePerson: t.participatedOrConducted === "RESOURCE_PERSON",
          fromDate: t.fromDate, toDate: t.toDate, place: t.place,
        })),
        awards: (profile.awardsRecognition ?? []).map((a) => ({ title: a.titleOfAward ?? "", agency: a.awardingAgencyBody, date: a.dateOfAward })),
      };
    }),
  };
  return buildAutoPoints(input);
}
