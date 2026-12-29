// The eleven Research & Innovation modules, as one registry.
//
// Each R&D list page knows its own endpoint, but the shared record page
// (/r-and-d/record/[module]/[id]) is reached by slug alone and has to resolve
// the rest. The three things it needs are all irregular enough that they can't
// be derived from the slug:
//
//   - research-profiles reads from the SINGULAR /api/college/research-profile
//   - the JSON key differs per module: records / projects / requests / publications
//
// so they're stated here rather than guessed. A module missing from this map
// simply has no record page; the page 404s rather than fetching a wrong URL.

export interface ResearchModuleConfig {
  /** Route segment under /r-and-d, and the key in this map. */
  slug: string;
  /** Path under /api/college. */
  apiPath: string;
  /** The array key in that endpoint's JSON response. */
  responseKey: string;
  /** Page heading for a single record of this kind. */
  label: string;
  /** What names a record in the module's PATCH route: most use the record id, two are keyed by the owner's uid. */
  decisionKey: "id" | "uid";
  /** The key ONE record is answered under by `GET <apiPath>/<id>` (the list uses `responseKey`): publication / project / record / request. */
  recordKey: string;
}

export const RESEARCH_MODULES: Record<string, ResearchModuleConfig> = {
  "publications": { slug: "publications", apiPath: "publications", responseKey: "publications", label: "Research Publication", decisionKey: "id", recordKey: "publication" },
  "research-profiles": { slug: "research-profiles", apiPath: "research-profile", responseKey: "requests", label: "Research Profile", decisionKey: "uid", recordKey: "request" },
  "citation-metrics": { slug: "citation-metrics", apiPath: "citation-metrics", responseKey: "requests", label: "Citation Metrics", decisionKey: "uid", recordKey: "request" },
  "consultancy-projects": { slug: "consultancy-projects", apiPath: "consultancy-projects", responseKey: "projects", label: "Consultancy Project", decisionKey: "id", recordKey: "project" },
  "seed-funding": { slug: "seed-funding", apiPath: "seed-funding", responseKey: "projects", label: "Seed Funding", decisionKey: "id", recordKey: "project" },
  "sponsored-projects": { slug: "sponsored-projects", apiPath: "sponsored-projects", responseKey: "projects", label: "Sponsored Research Project", decisionKey: "id", recordKey: "project" },
  "discovery-innovation": { slug: "discovery-innovation", apiPath: "discovery-innovation", responseKey: "records", label: "Discovery & Innovation (IPR)", decisionKey: "id", recordKey: "record" },
  "phd-supervision": { slug: "phd-supervision", apiPath: "phd-supervision", responseKey: "records", label: "Ph.D. Supervision", decisionKey: "id", recordKey: "record" },
  "research-services": { slug: "research-services", apiPath: "research-services", responseKey: "records", label: "Research Service & Contribution", decisionKey: "id", recordKey: "record" },
  "hackathons": { slug: "hackathons", apiPath: "hackathons", responseKey: "records", label: "Hackathon / Competition", decisionKey: "id", recordKey: "record" },
  "innovations": { slug: "innovations", apiPath: "innovations", responseKey: "records", label: "Innovation", decisionKey: "id", recordKey: "record" },
};

/** The endpoint that returns one record of this module (one document read; the list is never downloaded to find it). */
export function researchRecordUrl(config: Pick<ResearchModuleConfig, "apiPath">, id: string): string {
  return `/api/college/${config.apiPath}/${encodeURIComponent(id)}`;
}

/** Where a record of this module is viewed in full. */
export function researchRecordHref(slug: string, id: string): string {
  return `/r-and-d/record/${slug}/${id}`;
}
