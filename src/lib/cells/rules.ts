import { z } from "zod";
import { MAX_EVENT_SONGS } from "@/lib/songs/types";
import type { CellEventAudience, CellStage } from "./types";
import { CELL_EVENT_MODES, CELL_EVENT_TYPES, OFFICIAL_ROLES } from "./types";

// Pure rules of the cell module: the input shapes, the approval routes and who may decide at each stage. No I/O: the
// service feeds these with what it loaded, so each rule is unit-tested alone.

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
/** A web address people may add to an official (profile page, LinkedIn); blank is fine. */
const optionalWebAddress = z.string().trim().max(300).optional().transform((v) => v || undefined).refine((v) => !v || /^https?:\/\/[^\s]+$/i.test(v), "Enter a full web address starting with https://");
const dateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time");

export const formationInputSchema = z.object({
  name: text(100),
  shortName: text(20),
  purpose: text(2000),
  objectives: text(2000),
  notes: optionalText(2000),
});
export type FormationInput = z.infer<typeof formationInputSchema>;

export const cellEventInputSchema = z.object({
  audience: z.enum(["DEPARTMENT", "COLLEGE"]),
  title: text(150),
  eventType: z.enum(CELL_EVENT_TYPES, { message: "Choose the type of event" }),
  mode: z.enum(CELL_EVENT_MODES, { message: "Choose the mode of the event" }),
  description: text(3000),
  startAt: dateTime,
  endAt: dateTime,
  venue: text(200),
  bannerUrl: optionalText(2000),
  logoUrl: optionalText(2000),
  tags: z.array(text(40)).max(20),
  highlights: z.array(text(200)).max(20),
  outcomes: text(2000),
  years: z.array(z.number().int().min(1).max(8)).min(1, "Choose at least one year").max(8),
  departments: z.array(text(200)).max(60),
  capacity: z.number().int().positive().max(100_000).optional(),
  organiser: text(150),
  coOrganiser: optionalText(150),
  facilitator: optionalText(150),
  resourcePersons: z.array(z.object({
    name: text(150),
    role: z.enum(OFFICIAL_ROLES, { message: "Choose the role of every official" }),
    email: z.string().trim().max(200).email("Enter a valid email for every official"),
    bio: optionalText(500),
    expertise: optionalText(200),
    profileUrl: optionalWebAddress,
    linkedinUrl: optionalWebAddress,
    designation: optionalText(150),
    organisation: optionalText(200),
  })).max(30),
  faqs: z.array(z.object({ question: text(300), answer: text(1000) })).max(30),
  rules: z.array(text(300)).max(30),
  /** Ids from the campus song list; the server copies the songs onto the event. */
  songIds: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)).max(MAX_EVENT_SONGS, `Add at most ${MAX_EVENT_SONGS} songs.`).optional(),
}).refine((v) => v.endAt > v.startAt, { message: "The event must end after it starts", path: ["endAt"] });
export type CellEventInput = z.infer<typeof cellEventInputSchema>;

/** Formation: the requester's HOD, then the Principal. */
export const FORMATION_CHAIN: CellStage[] = ["HOD", "PRINCIPAL"];

/**
 * A department event: the Faculty Head, then the HOD (the Principal only sees it). A whole-college event is raised by the
 * Faculty Head and only the Principal decides it.
 */
export const eventChainFor = (audience: CellEventAudience): CellStage[] => (audience === "COLLEGE" ? ["PRINCIPAL"] : ["HEAD", "HOD"]);

export interface DecisionFacts {
  stage: string;
  actorUid: string;
  requesterUid: string;
  actorRoles: readonly string[];
  /** The actor is the Faculty Head of the request's cell (events only). */
  isCellHead: boolean;
  /** The actor, an HOD, heads the department the request is filed under. */
  headsRequestDepartment: boolean;
  alreadyApproved: boolean;
}

/** Who may decide a request at its current stage. Nobody decides their own, and nobody decides two stages. */
export function canDecideStage(f: DecisionFacts): boolean {
  if (f.actorUid === f.requesterUid) return false;
  if (f.alreadyApproved) return false;
  switch (f.stage) {
    case "HEAD": return f.isCellHead;
    case "HOD": return f.actorRoles.includes("HOD") && f.headsRequestDepartment;
    case "PRINCIPAL": return f.actorRoles.includes("PRINCIPAL") || f.actorRoles.includes("VICE_PRINCIPAL");
    default: return false;
  }
}

/** A department event is for the coordinator's own department only; a whole-college event may name any departments (none = all). */
export function eligibleDepartments(audience: CellEventAudience, department: string | undefined, chosen: readonly string[]): string[] {
  return audience === "DEPARTMENT" && department ? [department] : [...chosen];
}

/** The Principal only watches a department event: never a stage, always able to see it. */
export const principalSeesOnly = (audience: CellEventAudience) => audience === "DEPARTMENT";

/** Coordinators of a cell by id: one person once, in one department (their own). */
export const coordinatorId = (cellId: string, facultyId: string) => `${cellId}__${facultyId}`;
