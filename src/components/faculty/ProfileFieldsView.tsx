"use client";

import { qualifiedExamName } from "@/lib/faculty/qualifiedExams";
import {
  Section, SubLabel, Field, OptionalField, DegreeView, DocField, QualificationsView, hasValue, hasAnyValue,
} from "@/components/shared/ProfileFieldPrimitives";
import { designationLabel } from "@/lib/designations/config";
import { normalizeAcademicProfile } from "@/lib/faculty/academicProfileCompat";
import { PublicationsSection } from "@/components/faculty/PublicationsModuleView";
import { awardYear } from "@/lib/faculty/awardYear";
import { sortLatestFirst, dateSortKey } from "@/lib/faculty/latestFirst";
import { totalYearsOfExperience, formatDuration, durationBetween, allPreviousExperienceEntries, sortExperienceLatestFirst } from "@/lib/faculty/experienceCalc";
import { toDate, formatDate } from "@/lib/utils";
import {
  PROFESSIONAL_BODY_LABELS, MEMBERSHIP_VALIDITY_LABELS,
  ADMIN_RESPONSIBILITY_CATEGORY_LABELS, AWARD_CATEGORY_LABELS, QUALIFYING_EXAM_LABELS,
  AWARD_LEVEL_LABELS,
} from "@/types";
import type { FacultyProfileFields, CollegeType, ResearchPublication, PreviousInstitution } from "@/types";
import { FACT_GRID_COLS_2, FACT_GRID_COLS_3, FACT_GRID_COLS_4 } from "@/components/shared/factGrid";
import { PROFILE_MODULES } from "@/lib/faculty/profileModules";
import { TrainingEntriesSection } from "@/components/faculty/TrainingEntriesView";

// Prefers the real date; falls back to the legacy year-only value for a
// record that hasn't been re-saved under the new shape yet (see
// PreviousInstitution's own doc-comment in types/core.ts).
function formatInstitutionDate(date: string | undefined, year: number | undefined): string | number | undefined {
  if (date) {
    const d = new Date(date);
    if (!Number.isNaN(d.getTime())) return formatDate(d);
  }
  return year;
}

interface Props {
  profile: Partial<FacultyProfileFields> | undefined;
  includeTeachingAssignment?: boolean;
  hideFinancialModule?: boolean;
  collegeType?: CollegeType;
  // R&D-managed publication records for this person - the caller fetches
  // these itself (source varies: /api/college/publications for college-scoped
  // sessions, an embedded field for Management's separate API surface - see
  // the two management/faculty pages). Undefined while still loading.
  publications?: ResearchPublication[];
}

// ─── Per-module content (Modules 1-8, FacultyProfileFields) ────────────────────
// Each exported standalone so a per-module page (see profileModules.ts /
// FacultyProfileModuleContent) can render exactly one, instead of the whole
// scrolling ProfileFieldsView below.

export function QualificationModule({ profile, collegeType, hideHeader = false }: { profile: Partial<FacultyProfileFields> | undefined; collegeType?: CollegeType; hideHeader?: boolean }) {
  // Lift legacy key names on un-migrated docs (see academicProfileCompat.ts).
  const p = normalizeAcademicProfile(profile) ?? {};
  if (collegeType === "SCHOOL") {
    return (
      <Section number={1} title="General & Academic Profile" hideHeader={hideHeader}>
        <OptionalField label="Highest Qualification" value={p.highestQualification} />
        <OptionalField label="Research Areas/Interests" value={(p.researchAreasInterests ?? []).join(", ")} />
        <QualificationsView items={p.educationalQualifications} hideEmpty />
      </Section>
    );
  }
  return (
    <Section number={1} title="General & Academic Profile" hideHeader={hideHeader}>
      <OptionalField label="Highest Qualification" value={p.highestQualification} />
      <OptionalField label="Research Areas/Interests" value={(p.researchAreasInterests ?? []).join(", ")} />
      {hasValue(p.netSletSetGateOthers) && (
        <div className="@container">
          <div className={`grid gap-3 ${FACT_GRID_COLS_3}`}>
            <OptionalField label="NET/SLET/SET/GATE/Others" value={p.netSletSetGateOthers === "YES" ? "Yes" : p.netSletSetGateOthers === "NO" ? "No" : undefined} />
            {p.netSletSetGateOthers === "YES" && (
              <>
                <OptionalField label="Qualified Exam" value={p.qualifiedExam === "OTHER" ? (p.pleaseSpecifyExam || "Other") : (p.qualifiedExam ? QUALIFYING_EXAM_LABELS[p.qualifiedExam] : undefined)} />
                <OptionalField label="Exam Score" value={p.examScore} />
                <OptionalField label="Qualified Year" value={p.qualifiedYear} />
              </>
            )}
          </div>
        </div>
      )}
      {p.netSletSetGateOthers === "YES" && (p.additionalQualifiedExams ?? []).map((e, i) => (
        <div key={`exam-${i}`} className="@container">
          <div className={`grid gap-3 ${FACT_GRID_COLS_3}`}>
            <OptionalField label={`Qualified Exam ${i + 2}`} value={qualifiedExamName(e.exam, e.pleaseSpecifyExam) || undefined} />
            <OptionalField label="Exam Score" value={e.examScore} />
            <OptionalField label="Qualified Year" value={e.qualifiedYear} />
          </div>
        </div>
      ))}
      {/* Two cards side by side only when the section itself is wide enough (container query) - not just because the
          browser window is, which put two cramped cards next to each other beside the sidebar. */}
      <div className="@container">
      <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-2">
        <DegreeView label="Secondary Education" degree={p.secondaryEducation} level="HIGH_SCHOOL" />
        <DegreeView label="Intermediate / Diploma / ITI" degree={p.intermediateDiplomaIti} level="INTERMEDIATE" />
        <DegreeView label="UG Details" degree={p.ugDetails} level="UG" />
        {(p.additionalUgDetails ?? []).map((d, i) => <DegreeView key={`ug-${i}`} label={`UG Details ${i + 2}`} degree={d} level="UG" />)}
        <DegreeView label="PG Details" degree={p.pgDetails} level="PG" />
        {(p.additionalPgDetails ?? []).map((d, i) => <DegreeView key={`pg-${i}`} label={`PG Details ${i + 2}`} degree={d} level="PG" />)}
        <DegreeView label="Ph.D. Details" degree={p.phdDetails} level="DOCTORAL" />
        {(p.additionalPhdDetails ?? []).map((d, i) => <DegreeView key={`phd-${i}`} label={`Ph.D. Details ${i + 2}`} degree={d} level="DOCTORAL" />)}
        <DegreeView label="Postdoctoral Fellowship Details" degree={p.postdoctoralFellowshipDetails} level="POST_DOCTORAL" />
      </div>
      </div>
    </Section>
  );
}

export function ExperienceModule({
  profile, includeTeachingAssignment = true, joiningDate, hideHeader = false,
}: {
  profile: Partial<FacultyProfileFields> | undefined;
  includeTeachingAssignment?: boolean;
  hideHeader?: boolean;
  // Optional - when the caller has it (FacultyProfileModuleContent does),
  // shows the live "Total Years of Experience" fact (Previous Experience
  // rows + time served since joining, ticking up day by day - see
  // experienceCalc.ts) above the row list. Omitted entirely otherwise.
  joiningDate?: Parameters<typeof toDate>[0];
}) {
  // Lift legacy key names on un-migrated docs (see academicProfileCompat.ts).
  const p = normalizeAcademicProfile(profile) ?? {};
  const teaching = p.teachingAssignment;
  const allExperienceEntries = allPreviousExperienceEntries(p);
  const hasExperienceData = !!(joiningDate || allExperienceEntries.length > 0);
  // `unplacedRole` is legacy shared text normalizeAcademicProfile could not move onto an
  // entry (nothing to hold it, or the latest entry already has different text) - shown
  // read-only so it never silently disappears.
  const experienceGroups: { label: string; entries: PreviousInstitution[]; roleLabel: string; unplacedRole: string | undefined }[] = [
    { label: "Academic Experience", entries: sortExperienceLatestFirst(p.academicExperience ?? []), roleLabel: "Academic Roles/Responsibilities", unplacedRole: p.teachingRolesResponsibilities },
    { label: "Industry Experience", entries: sortExperienceLatestFirst(p.industryExperience ?? []), roleLabel: "Industry Roles/Responsibilities", unplacedRole: p.industryRolesResponsibilities },
    { label: "Research Experience", entries: sortExperienceLatestFirst(p.researchExperience ?? []), roleLabel: "Research Roles/Responsibilities", unplacedRole: p.researchRolesResponsibilities },
  ];
  return (
    <Section number={2} title="Previous Experience" hideHeader={hideHeader}>
      {hasExperienceData && (
        <OptionalField label="Total Years of Experience" value={formatDuration(totalYearsOfExperience(allExperienceEntries, joiningDate))} />
      )}
      {experienceGroups.map((group) => (
        // Nothing recorded for this group and no legacy unplaced text either -
        // skip the whole group (header included) rather than a bare label.
        (group.entries.length > 0 || group.unplacedRole) && (
        <div className="space-y-2" key={group.label}>
          <SubLabel>{group.label}</SubLabel>
          {group.unplacedRole && <OptionalField label={`${group.roleLabel} (legacy, not tied to an entry)`} value={group.unplacedRole} />}
          {group.entries.length > 0 && (
            <div className="space-y-2">
              {group.entries.map((inst, i) => (
                <div key={i} className="@container">
                  <div className={`rounded-md border bg-muted/20 shadow-sm p-2 grid gap-2 ${FACT_GRID_COLS_3}`}>
                    <OptionalField label="Institution Name" value={inst.institutionName} />
                    <OptionalField label="Place of the University/College" value={inst.place} />
                    <OptionalField label="Designation" value={inst.designation} />
                    <OptionalField label="From Date" value={formatInstitutionDate(inst.fromDate, inst.fromYear)} />
                    <OptionalField label="To Date" value={formatInstitutionDate(inst.toDate, inst.toYear)} />
                    <OptionalField label="Joining Salary" value={inst.joiningSalary} />
                    <OptionalField label="Leaving Salary" value={inst.leavingSalary} />
                    <OptionalField label={group.roleLabel} value={inst.rolesResponsibilities} />
                    <OptionalField label="Reason for Leaving" value={inst.reasonForLeaving} />
                    <OptionalField label="NOC Obtained" value={inst.nocObtained === "YES" ? "Yes" : inst.nocObtained === "NO" ? "No" : undefined} />
                    <DocField label="Experience Certificate" url={inst.experienceCertificateUrl} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        )
      ))}
      {(p.promotionHistory ?? []).length > 0 && (
        <div className="space-y-2">
          <SubLabel>Promotion History</SubLabel>
          <div className="space-y-2">
            {p.promotionHistory?.map((promo, i) => (
              <div key={i} className="@container">
                <div className={`rounded-md border bg-muted/20 shadow-sm p-2 grid gap-2 ${FACT_GRID_COLS_3}`}>
                  {/* Stored as a catalogue code (ASSISTANT_PROFESSOR, …) since
                      it's a dropdown - labelled here so the view doesn't show
                      the raw code. Free text from "Other" passes through
                      designationLabel unchanged. */}
                  <OptionalField label="Designation" value={designationLabel(promo.designation)} />
                  <OptionalField
                    label="Experience in this Designation"
                    value={promo.fromDate ? formatDuration(durationBetween(promo.fromDate, promo.toDate || new Date().toISOString().slice(0, 10))) : undefined}
                  />
                  <OptionalField label="From Date" value={promo.fromDate} />
                  <OptionalField label="To Date" value={promo.toDate ?? "Ongoing"} />
                  <DocField label="Promotion Order" url={promo.promotionOrderUrl} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {includeTeachingAssignment && (teaching?.courses ?? []).length > 0 && (
        <div className="rounded-lg border bg-muted/20 shadow-sm p-3 space-y-2">
          <SubLabel>Current Teaching Assignment</SubLabel>
          <div className="@container">
            <div className={`grid gap-2 ${FACT_GRID_COLS_3}`}>
              {teaching?.courses.map((c, i) => (
                <div key={i} className="rounded-md bg-background shadow-sm border p-2">
                  <p className="text-sm font-medium">{c.code} - {c.name}</p>
                  <p className="text-xs text-muted-foreground">{c.weeklyCreditHours} hrs/week</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}

// Individual publication records are R&D-managed (see PublicationsModuleView) -
// this just renders whatever list the caller already fetched from R&D's API
// surface. `publications` is undefined while the caller is still loading it.
export function ResearchModule({ profile, publications }: { profile: Partial<FacultyProfileFields> | undefined; publications?: ResearchPublication[] }) {
  return <PublicationsSection publications={publications ?? null} academicProfile={profile} />;
}

// The researcher IDs/links - split out of ResearchModule so this flat view
// mirrors ResearchInnovationModule's tab split (Research Publications vs.
// Research Profiles), same underlying academicProfile fields either way.
export function ResearchProfilesModule({ profile }: { profile: Partial<FacultyProfileFields> | undefined }) {
  const p = profile ?? {};
  return (
    <Section number={3} title="Research Profiles">
      <div className="@container">
        <div className={`grid gap-3 ${FACT_GRID_COLS_3}`}>
          <Field label="ORCID iD" value={p.orcidId} />
          <Field label="Scopus Author ID" value={p.scopusAuthorId} />
          <Field label="Researcher ID" value={p.researcherId} />
          <Field label="Google Scholar ID" value={p.googleScholarId} />
          <Field label="IRINS Profile" value={p.irinsProfile} />
        </div>
      </div>
    </Section>
  );
}

// Counts of everything on this page, each a button that scrolls to its list - the page is long and the lists sit one
// under another. Only groups that have entries are shown.
function MentorshipJumpBar({ profile: p }: { profile: Partial<FacultyProfileFields> }) {
  const groups = [
    { id: "pd-programs", label: "FDPs, Workshops, MOOCs & Certifications", n: p.fdpsWorkshopsMoocsCertifications?.length ?? 0 },
    { id: "pd-memberships", label: "Professional Memberships", n: p.professionalMemberships?.length ?? 0 },
    { id: "pd-awards", label: "Awards & Recognition", n: p.awardsRecognition?.length ?? 0 },
    { id: "pd-responsibilities", label: "Academic Responsibilities", n: p.academicResponsibilities?.length ?? 0 },
    { id: "pd-labs", label: "New Labs Established", n: p.newLabsEstablished?.length ?? 0 },
  ].filter((g) => g.n > 0);
  // One group needs no index.
  if (groups.length < 2) return null;
  return (
    <nav aria-label="Jump to a list" className="flex flex-wrap gap-2">
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          onClick={() => document.getElementById(g.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {g.label}
          <span className="rounded-full bg-primary/10 px-1.5 text-primary tabular-nums">{g.n}</span>
        </button>
      ))}
    </nav>
  );
}

export function MentorshipModule({
  profile, ownerName, hideHeader = false,
}: {
  profile: Partial<FacultyProfileFields> | undefined;
  hideHeader?: boolean;
  // This profile's own display name - fallback for entry #1 in a "Conducted"
  // training entry's Name of the Faculty / Coordinator when its stored value
  // is blank (a record saved before TrainingEntryFields started keeping that
  // field reliably in sync - see its own doc-comment). Omitted entirely
  // falls back further to "-".
  ownerName?: string;
}) {
  // Lift legacy key names on un-migrated docs (see academicProfileCompat.ts).
  const p = normalizeAcademicProfile(profile) ?? {};
  // Every list below shows the most recent first (rows with no date last).
  const responsibilities = sortLatestFirst(p.academicResponsibilities, (r) => dateSortKey(r.fromDate, r.fromYear));
  const memberships = sortLatestFirst(p.professionalMemberships, (m) => dateSortKey(m.validFrom ?? m.memberSince ?? m.sinceMonthYear, m.sinceYear));
  const awards = sortLatestFirst(p.awardsRecognition, (a) => dateSortKey(a.dateOfAward, awardYear(a)));
  return (
    <Section number={5} title={PROFILE_MODULES.mentorship.label} hideHeader={hideHeader}>
      <MentorshipJumpBar profile={p} />
      {(p.newLabsEstablished ?? []).length > 0 && (
        <div className="space-y-2 scroll-mt-24" id="pd-labs">
          <SubLabel>New Labs Established ({p.newLabsEstablished?.length})</SubLabel>
          {p.newLabsEstablished?.map((lab, i) => (
            <div key={i} className="@container">
              <div className={`rounded-md border bg-muted/20 shadow-sm p-2 grid gap-2 ${FACT_GRID_COLS_2}`}>
                <OptionalField label="Facility Details" value={lab.facilityDetails} />
                <OptionalField label="Outcomes" value={lab.outcomes} />
              </div>
            </div>
          ))}
        </div>
      )}

      {(p.academicResponsibilities ?? []).length > 0 && (
        <div className="space-y-2 scroll-mt-24" id="pd-responsibilities">
          <SubLabel>Academic Responsibilities ({p.academicResponsibilities?.length})</SubLabel>
          {responsibilities.map((r, i) => (
            <div key={i} className="@container">
              <div className={`rounded-md border bg-muted/20 shadow-sm p-2 grid gap-2 ${FACT_GRID_COLS_4}`}>
                <OptionalField label="Category" value={ADMIN_RESPONSIBILITY_CATEGORY_LABELS[r.category]} />
                {r.category === "OTHER" && <OptionalField label="Other Category" value={r.otherCategory} />}
                <OptionalField label="Description" value={r.description} />
                <OptionalField label="From Date" value={formatInstitutionDate(r.fromDate, r.fromYear)} />
                <OptionalField label="To Date" value={formatInstitutionDate(r.toDate, r.toYear) ?? "Ongoing"} />
              </div>
            </div>
          ))}
        </div>
      )}

      {(p.fdpsWorkshopsMoocsCertifications ?? []).length > 0 && (
        <TrainingEntriesSection entries={p.fdpsWorkshopsMoocsCertifications ?? []} ownerName={ownerName} />
      )}

      {(p.professionalMemberships ?? []).length > 0 && (
        <div className="space-y-2 scroll-mt-24" id="pd-memberships">
          <SubLabel>Professional Memberships ({p.professionalMemberships?.length})</SubLabel>
          {memberships.map((m, i) => (
            <div key={i} className="@container">
              <div className={`rounded-md border bg-muted/20 shadow-sm p-2 grid gap-2 ${FACT_GRID_COLS_3}`}>
                <OptionalField label="Body" value={PROFESSIONAL_BODY_LABELS[m.body]} />
                {m.body === "OTHER" && <OptionalField label="Body Name" value={m.bodyName} />}
                <OptionalField label="Membership Type" value={m.membershipType} />
                <OptionalField label="Membership ID" value={m.membershipId} />
                <OptionalField label="Membership Validity" value={m.membershipValidity ? MEMBERSHIP_VALIDITY_LABELS[m.membershipValidity] : undefined} />
                {m.membershipValidity === "ANNUAL" ? (
                  <>
                    <OptionalField label="Valid From" value={m.validFrom} />
                    <OptionalField label="Valid To" value={m.validTo} />
                  </>
                ) : (
                  <OptionalField label="Member Since" value={m.memberSince ?? m.sinceMonthYear ?? (m.sinceYear ? String(m.sinceYear) : undefined)} />
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {(p.awardsRecognition ?? []).length > 0 && (
        <div className="space-y-2 scroll-mt-24" id="pd-awards">
          <SubLabel>Awards &amp; Recognition ({p.awardsRecognition?.length})</SubLabel>
          {awards.map((a, i) => (
            <div key={i} className="@container">
              <div className={`rounded-md border bg-muted/20 shadow-sm p-2 grid gap-2 ${FACT_GRID_COLS_4}`}>
                <OptionalField label="Category" value={AWARD_CATEGORY_LABELS[a.category]} />
                {a.category === "OTHER" && <OptionalField label="Other Category" value={a.otherCategory} />}
                <OptionalField label="Title of Award" value={a.titleOfAward} />
                <OptionalField label="Awarding Agency/Body" value={a.awardingAgencyBody} />
                {/* dateOfAward, falling back to the legacy year-only value on a record not re-saved yet */}
                <OptionalField label="Date of Award" value={a.dateOfAward ?? awardYear(a)} />
                <OptionalField label="State / National / International" value={a.stateNationalInternational ? AWARD_LEVEL_LABELS[a.stateNationalInternational] : undefined} />
                <OptionalField label="Other Details" value={a.otherDetails} />
                <DocField label="Certificate" url={a.certificateUrl} />
              </div>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function FinancialModule({ profile, hideHeader = false }: { profile: Partial<FacultyProfileFields> | undefined; hideHeader?: boolean }) {
  // Lift legacy key names on un-migrated docs (see academicProfileCompat.ts).
  const p = normalizeAcademicProfile(profile) ?? {};
  return (
    <Section number={6} title={PROFILE_MODULES.financial.label} hideHeader={hideHeader}>
      {hasValue(p.monthlySalary) && (
        <div className="rounded-lg border bg-muted/20 shadow-sm p-3">
          <SubLabel>Current Financial Standing</SubLabel>
          <div className="mt-2">
            <OptionalField label="Monthly Salary (₹)" value={p.monthlySalary} />
          </div>
        </div>
      )}
      {hasAnyValue(p.grossAnnualCTC, p.incrementsAwarded, p.fundingConsultancyRevenueGeneration) && (
        <div className="rounded-lg border bg-muted/20 shadow-sm p-3">
          <SubLabel>Budgetary Impact</SubLabel>
          <div className="@container">
            <div className={`mt-2 grid gap-3 ${FACT_GRID_COLS_3}`}>
              <OptionalField label="Gross Annual CTC (₹)" value={p.grossAnnualCTC} />
              <OptionalField label="Increments Awarded" value={p.incrementsAwarded} />
              <OptionalField label="Funding/Consultancy Revenue Generation (₹)" value={p.fundingConsultancyRevenueGeneration} />
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}

export function OthersModule({ profile }: { profile: Partial<FacultyProfileFields> | undefined }) {
  const p = profile ?? {};
  return (
    <Section number={7} title={PROFILE_MODULES.others.label}>
      {hasValue(p.otherInformation) && <p className="text-sm whitespace-pre-wrap">{p.otherInformation}</p>}
    </Section>
  );
}

// Full scrolling view - all 7 modules stacked - kept for any caller that still
// wants the single-page layout (e.g. printable exports).
export function ProfileFieldsView({ profile, includeTeachingAssignment = true, hideFinancialModule = false, collegeType, publications }: Props) {
  return (
    <div className="space-y-5">
      <QualificationModule profile={profile} collegeType={collegeType} />
      <ExperienceModule profile={profile} includeTeachingAssignment={includeTeachingAssignment} />
      <ResearchModule profile={profile} publications={publications} />
      <ResearchProfilesModule profile={profile} />
      <MentorshipModule profile={profile} />
      {!hideFinancialModule && <FinancialModule profile={profile} />}
      <OthersModule profile={profile} />
    </div>
  );
}
