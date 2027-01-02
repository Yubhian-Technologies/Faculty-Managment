export const dynamic = "force-dynamic";

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { researchBodyProblem, type Json } from "@/lib/research/inputRules";
import { validatePublicationInput } from "@/lib/research/validateResearchInput";
import { NextResponse } from "next/server";
import { requireCollegeMember, verifySession } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { holdsRole } from "@/lib/roles/seatRoles";
import { isPageCursor, verifiedPageSize, wantsWholeCollege } from "@/lib/research/listScope";
import { isVisibleToRnD, notifyReviewer, resolveSubmissionRoute, routeFields } from "@/lib/research/coordinatorReview";
import { PUBLICATION_ELIGIBLE_ROLES } from "@/lib/publications/eligibleRoles";
import { resolveOwnerDesignation } from "@/lib/publications/resolveOwnerDesignation";
import { finalizePublicationDetails, deriveFlatFields } from "@/lib/publications/deriveFlatFields";
import { checkIsbnForSave } from "@/lib/publications/isbnGuard";
import { duplicateRefusalForSave, invalidateCollegePublications, withRepeatWarnings } from "@/lib/publications/duplicateWarningServer";
import { keyFields, keysOfStored } from "@/lib/publications/identityKeys";
import { storedFromDoc, type StoredPublicationData } from "@/lib/publications/storedPublication";
import type { StoredPublication } from "@/lib/publications/duplicateWarning";
import type { PublicationDetails, PublicationStatus, UserRole } from "@/types";

// Every college-scoped staff role - any of them can read their own
// publications; only R_AND_D can read across the whole college or write.
const COLLEGE_STAFF_ROLES = PUBLICATION_ELIGIBLE_ROLES;

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    // SUPER_ADMIN has no session.collegeId (GLOBAL scope), so it can't go
    // through requireCollegeMember - resolve the college from an explicit
    // query param instead (e.g. the resume-download flow on the Users page,
    // which needs a specific person's R&D-managed publications).
    const globalSession = await verifySession();
    let collegeId: string;
    let role: string;
    // Whether the caller is the college's R&D head, which `role` alone cannot
    // say: an R&D head who also holds a same-level seat (e.g. HOD) resolves to
    // that one and would otherwise see only their own records. See holdsRole.
    let isRnD: boolean;
    let uid: string;
    if (globalSession?.role === "SUPER_ADMIN") {
      const collegeIdParam = searchParams.get("collegeId");
      if (!collegeIdParam) return NextResponse.json({ error: "Select a college." }, { status: 400 });
      collegeId = collegeIdParam;
      role = globalSession.role;
      isRnD = false;
      uid = globalSession.uid;
    } else {
      const session = await requireCollegeMember(...COLLEGE_STAFF_ROLES);
      collegeId = session.collegeId;
      role = session.role;
      isRnD = holdsRole(session, "R_AND_D");
      uid = session.uid;
    }

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(collegeId).collection("publications");

    // A record shows on a person's profile whether they're the submitter
    // (`uid`) or a verified Internal co-author (`internalAuthorUids`) - both
    // queried and merged by doc id.
    async function fetchFor(targetUid: string) {
      const [ownSnap, coAuthoredSnap] = await Promise.all([
        coll.where("uid", "==", targetUid).get(),
        coll.where("internalAuthorUids", "array-contains", targetUid).get(),
      ]);
      const byId = new Map<string, unknown>();
      for (const d of [...ownSnap.docs, ...coAuthoredSnap.docs]) byId.set(d.id, { id: d.id, ...d.data() });
      return Array.from(byId.values());
    }

    // R&D manages every record (optionally drilling into one uid); Principal/VP/HOD
    // may look up a specific uid too, since they already have full read access to
    // any faculty member's profile elsewhere (module-tile View pages). SUPER_ADMIN
    // gets the same drill-down access. Every other role can only ever see their
    // own (+ co-authored) rows, regardless of query params. R&D's whole-college
    // read happens only when the review page asks for it (?scope=all): this
    // endpoint also serves the caller's own Research Publications module page,
    // which must stay their own rows. See wantsWholeCollege.
    const canQueryAnyUid = isRnD || ["R_AND_D", "PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN", "COLLEGE_OFFICE"].includes(role);
    const uidFilter = canQueryAnyUid ? searchParams.get("uid") : null;
    const wholeCollege = !uidFilter && wantsWholeCollege(request, isRnD);
    // Anything that is not this person's own rows - the queue, or a drill-down
    // into someone else - is limited below to what has reached R&D.
    const viewingOthers = wholeCollege || (!!uidFilter && uidFilter !== uid);
    let rawPublications: unknown[];
    let verifiedNext: string | null | undefined; // set only for ?view=verified / all-verified
    let preloaded: StoredPublication[] | undefined; // the whole college, only for ?view=all-verified
    if (uidFilter) rawPublications = await fetchFor(uidFilter);
    else if (wholeCollege && searchParams.get("view") === "pending") {
      // The review queue: only what waits for R&D, one indexed query (about one read per waiting record).
      rawPublications = (await coll.where("status", "==", "PENDING").get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    } else if (wholeCollege && searchParams.get("view") === "all-verified") {
      // "Load All": the whole college in ONE read, the repeat warnings worked out from that same copy (a page-by-page
      // load would read every record a second time through the key lookup). One read per record, and only on request.
      const snap = await coll.get();
      rawPublications = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      verifiedNext = null;
      preloaded = snap.docs
        .map((d) => storedFromDoc(d.id, d.data() as StoredPublicationData))
        .filter((r): r is StoredPublication => r !== null);
    } else if (wholeCollege && searchParams.get("view") === "verified") {
      // Verified records, one page of documents at a time in document-id order (a record with no status - older
      // R&D-entered ones - has no field to query, so the page is filtered here). `next` is the last document read.
      const size = verifiedPageSize(searchParams.get("limit"));
      let q = coll.orderBy("__name__").limit(size);
      const after = searchParams.get("after");
      if (after !== null) {
        // The cursor is a document id handed out by this route; Firestore refuses anything else (a path, an empty value).
        if (!isPageCursor(after)) return NextResponse.json({ error: "Unable to load the next page. Reload the list and try again." }, { status: 400 });
        q = q.startAfter(after);
      }
      const snap = await q.get();
      rawPublications = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      verifiedNext = snap.docs.length === size ? snap.docs[snap.docs.length - 1].id : null;
    } else if (wholeCollege || role === "SUPER_ADMIN") rawPublications = (await coll.get()).docs.map((d) => ({ id: d.id, ...d.data() }));
    else rawPublications = await fetchFor(uid);

    const publications = rawPublications
      .map((p) => p as Record<string, unknown>)
      // A record with no `status` predates self-submission and was R&D-added
      // - treat that as approved. Only R&D (manages the review queue) and the
      // record's own owner (sees their own pending/rejected submissions) ever
      // see anything else; every other viewer - including Principal/HOD
      // drilling into someone else's uid - only sees approved/legacy rows.
      .filter((p) => {
        const pub = p as { status?: PublicationStatus; uid?: string; internalAuthorUids?: string[] };
        if (!pub.status || pub.status === "APPROVED") return true;
        if (verifiedNext !== undefined) return false; // a verified page lists verified records only
        // Records still with a department's R&D Coordinator (or sent back to
        // their submitter) only reach R&D once forwarded.
        if (viewingOthers) return isRnD ? isVisibleToRnD(pub.status) : role === "SUPER_ADMIN";
        return role === "SUPER_ADMIN" || pub.uid === uid || (pub.internalAuthorUids ?? []).includes(uid);
      })
      .sort((a, b) => ((b as { publicationYear?: number }).publicationYear ?? 0) - ((a as { publicationYear?: number }).publicationYear ?? 0));

    // Repeats are pointed out on every listed record, old ones included.
    const listed = await withRepeatWarnings(db, collegeId, publications, preloaded);
    return NextResponse.json(verifiedNext === undefined ? { publications: listed } : { publications: listed, next: verifiedNext });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/publications GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...PUBLICATION_ELIGIBLE_ROLES);
    const isRnD = holdsRole(session, "R_AND_D");

    const rawBody = await readJsonBody(request);
    const inputProblem = researchBodyProblem(rawBody) ?? validatePublicationInput(rawBody as Json);
    if (inputProblem) return NextResponse.json({ error: inputProblem }, { status: 400 });
    const body = rawBody as {
      uid?: string;
      title?: string;
      coAuthors?: string;
      journalOrConference?: string;
      publicationYear?: number;
      indexing?: string;
      driveLink?: string;
      details?: PublicationDetails;
    };
    // Self-submission can only ever credit the submitter's own login -
    // any `uid` in the body is ignored for everyone except R&D, who is
    // recording it on someone else's behalf.
    //
    // R&D falls back to their OWN uid when the body names nobody. The
    // Research & Innovation module posts `{ details }` with no uid by design
    // ("the server infers the submitter from their own session"), which is
    // right for every other role - but an R&D member recording their own
    // publication through that module hit `uid === undefined` and was turned
    // away with "uid, title, journalOrConference and publicationYear are
    // required". Their own Add Publication page still names the staff member
    // explicitly, so recording on someone else's behalf is unaffected.
    const uid = (isRnD ? body.uid : undefined) ?? session.uid;
    const db = getAdminDb();
    const finalized = body.details ? await finalizePublicationDetails(db, session.collegeId, body.details) : undefined;
    const details = finalized?.details;
    const internalAuthorUids = finalized?.internalAuthorUids ?? [];
    const flat = details ? deriveFlatFields(details) : null;
    const title = flat?.title ?? body.title;
    const coAuthors = flat?.coAuthors ?? body.coAuthors;
    const journalOrConference = flat?.journalOrConference ?? body.journalOrConference;
    const publicationYear = flat?.publicationYear ?? body.publicationYear;
    const indexing = flat?.indexing ?? body.indexing;
    const driveLink = flat?.driveLink ?? body.driveLink;

    if (!uid || !title || (!details && (!journalOrConference || !publicationYear))) {
      return NextResponse.json({ error: "uid, title, journalOrConference and publicationYear are required" }, { status: 400 });
    }

    if (details) {
      const isbnError = checkIsbnForSave(details.type, details.isbnNumber);
      if (isbnError) return NextResponse.json({ error: isbnError }, { status: 400 });
    }

    const ownerSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(uid).get();
    if (!ownerSnap.exists) {
      return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    }
    const owner = ownerSnap.data() as { name?: string; role?: UserRole };
    if (!owner.role || !PUBLICATION_ELIGIBLE_ROLES.includes(owner.role)) {
      return NextResponse.json({ error: "Publications can only be recorded for staff, not students" }, { status: 400 });
    }

    let addedByName = "R&D";
    try {
      const addedBySnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
      addedByName = (addedBySnap.data() as { name?: string } | undefined)?.name ?? (isRnD ? "R&D" : "Unknown");
    } catch { /* best-effort */ }

    // The same publication already recorded in this college - by this person or
    // anyone else, linked as co-author or not - is refused, so a paper is
    // entered once. What counts as "the same" depends on the type (see
    // duplicateWarning.ts); a record missing half its pair is not compared.
    const duplicate = await duplicateRefusalForSave(db, session.collegeId, uid, details, undefined);
    if (duplicate) return NextResponse.json({ error: duplicate }, { status: 409 });

    const ownerDesignation = await resolveOwnerDesignation(db, session.collegeId, uid, owner.role);

    const route = await resolveSubmissionRoute(db, session.collegeId, uid, isRnD);
    const now = new Date();
    const docRef = await db.collection("colleges").doc(session.collegeId).collection("publications").add({
      collegeId: session.collegeId,
      uid,
      ownerName: owner.name ?? "Unknown",
      ownerRole: owner.role,
      ...(ownerDesignation ? { ownerDesignation } : {}),
      // R&D is the verifying authority itself - anything it adds directly is
      // already official. Everyone else's own submission needs R&D's review
      // before it counts as an official record.
      status: route.status satisfies PublicationStatus,
      ...routeFields(route),
      ...(details ? { details, internalAuthorUids } : {}),
      title,
      coAuthors: coAuthors ?? "",
      journalOrConference,
      publicationYear,
      ...(indexing ? { indexing } : {}),
      ...(driveLink ? { driveLink } : {}),
      // identityKey / doiKey: what the duplicate lookup finds this record by (lib/publications/identityKeys.ts).
      ...keyFields(keysOfStored({ details, driveLink })),
      addedBy: session.uid,
      addedByName,
      createdAt: now,
      updatedAt: now,
    });
    invalidateCollegePublications(session.collegeId);

    await writeAuditLogSafe(db, session.collegeId, { action: "RD_PUBLICATION_CREATED", performedBy: session.uid, performedByName: addedByName, targetId: docRef.id, details: { title, uid } });

    await notifyReviewer(db, session.collegeId, route, {
      type: "PUBLICATION_PENDING_VERIFICATION", title: "New publication submitted for verification",
      message: `${owner.name ?? "A staff member"} submitted "${title}" for verification`,
      rndLink: "/r-and-d/publications",
    });

    return NextResponse.json({ id: docRef.id }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/publications POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
