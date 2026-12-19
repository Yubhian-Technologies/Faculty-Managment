export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { hostelContext, hostelError } from "@/lib/hostel/http";
import { listHostelAcademicYears } from "@/lib/hostel/academicYears";
import { hostelCol, listAllotments, summarize } from "@/lib/hostel/server";
import type {
  HostelAssetRequest,
  HostelCaretaker,
  HostelIncidentReport,
  HostelIssueReport,
  HostelRep,
  HostelRepMeeting,
} from "@/types/hostel";

// Enriched overview: block stats, college occupancy, staffing counts, pending operational counts, and academic schedule.
export async function GET(request: Request) {
  try {
    const { db, locationId, actor } = await hostelContext(request);
    const allBlocks = await summarize(db, locationId);
    const blocks = actor.role === "WARDEN"
      ? allBlocks.filter((b) => b.wardenUids.includes(actor.uid))
      : allBlocks;
    const blockIdSet = new Set(blocks.map((b) => b.id));

    const [
      allottedAll,
      repsSnap,
      caretakersSnap,
      wardensSnap,
      incidentsSnap,
      assetReqSnap,
      issuesSnap,
      meetingsSnap,
      academicYears,
    ] = await Promise.all([
      listAllotments(db, locationId),
      hostelCol(db, locationId, "hostelReps").get(),
      hostelCol(db, locationId, "hostelCaretakers").get(),
      hostelCol(db, locationId, "locationUsers").where("role", "==", "WARDEN").get(),
      hostelCol(db, locationId, "hostelIncidents").get(),
      hostelCol(db, locationId, "hostelAssetRequests").get(),
      hostelCol(db, locationId, "hostelIssues").get(),
      hostelCol(db, locationId, "hostelRepMeetings").get(),
      listHostelAcademicYears(db, locationId, actor.role === "WARDEN" ? [...blockIdSet] : undefined),
    ]);

    const allotted = allottedAll.filter((a) => blockIdSet.has(a.blockId));
    const byCollege: Record<string, number> = {};
    for (const a of allotted) byCollege[a.collegeId] = (byCollege[a.collegeId] ?? 0) + 1;

    const wardenNames = new Map<string, string>();
    let activeWardenCount = 0;
    const wardenUidsSeen = new Set<string>();
    for (const doc of wardensSnap.docs) {
      const d = doc.data() as { name?: string; isActive?: boolean };
      if (d.isActive !== false) {
        wardenNames.set(doc.id, d.name ?? doc.id);
        activeWardenCount++;
      }
    }

    const blockDetails: Record<string, {
      wardenNames: string[];
      repCount: number;
      caretakerCount: number;
      openIncidents: number;
      pendingIssues: number;
      pendingAssetRequests: number;
    }> = {};
    for (const b of blocks) {
      const names = b.wardenUids.map((uid) => wardenNames.get(uid)).filter((n): n is string => Boolean(n));
      b.wardenUids.forEach((uid) => { if (wardenNames.has(uid)) wardenUidsSeen.add(uid); });
      blockDetails[b.id] = {
        wardenNames: names,
        repCount: 0,
        caretakerCount: 0,
        openIncidents: 0,
        pendingIssues: 0,
        pendingAssetRequests: 0,
      };
    }

    let repCount = 0;
    for (const doc of repsSnap.docs) {
      const r = doc.data() as HostelRep;
      if (!blockIdSet.has(r.blockId)) continue;
      repCount++;
      blockDetails[r.blockId].repCount++;
    }

    let caretakerCount = 0;
    for (const doc of caretakersSnap.docs) {
      const c = doc.data() as HostelCaretaker;
      if (c.active === false || !blockIdSet.has(c.blockId)) continue;
      caretakerCount++;
      blockDetails[c.blockId].caretakerCount++;
    }

    let openIncidents = 0;
    for (const doc of incidentsSnap.docs) {
      const inc = doc.data() as HostelIncidentReport;
      const incBlocks = Array.isArray(inc.blockIds) && inc.blockIds.length > 0 ? inc.blockIds : [inc.blockId];
      const matched = incBlocks.filter((id) => blockIdSet.has(id));
      if (matched.length === 0) continue;
      if (inc.status === "OPEN") {
        openIncidents++;
        for (const bid of matched) blockDetails[bid].openIncidents++;
      }
    }

    let pendingAssetRequests = 0;
    let approvedAssetRequests = 0;
    for (const doc of assetReqSnap.docs) {
      const req = doc.data() as HostelAssetRequest;
      if (!blockIdSet.has(req.blockId)) continue;
      if (req.status === "PENDING") {
        pendingAssetRequests++;
        blockDetails[req.blockId].pendingAssetRequests++;
      } else if (req.status === "APPROVED") {
        approvedAssetRequests++;
      }
    }

    let pendingIssues = 0;
    for (const doc of issuesSnap.docs) {
      const iss = doc.data() as HostelIssueReport;
      if (!blockIdSet.has(iss.blockId)) continue;
      if (iss.status === "PENDING") {
        pendingIssues++;
        blockDetails[iss.blockId].pendingIssues++;
      }
    }

    let upcomingMeetings = 0;
    let sharedMeetings = 0;
    for (const doc of meetingsSnap.docs) {
      const m = doc.data() as HostelRepMeeting;
      const applies = m.blockId === ""
        ? (actor.role !== "WARDEN" || m.invitedReps.some((r) => blockIdSet.has(r.blockId)))
        : blockIdSet.has(m.blockId);
      if (!applies) continue;
      if (m.sharedWithAdmin) sharedMeetings++;
      else upcomingMeetings++;
    }

    const totalBeds = blocks.reduce((n, b) => n + b.beds, 0);
    const totalAcBeds = blocks.reduce((n, b) => n + b.acBeds, 0);

    return NextResponse.json({
      blocks,
      byCollege,
      totals: {
        blocks: blocks.length,
        rooms: blocks.reduce((n, b) => n + b.rooms, 0),
        beds: totalBeds,
        acBeds: totalAcBeds,
        occupied: blocks.reduce((n, b) => n + b.occupied, 0),
      },
      staffCounts: {
        wardens: actor.role === "WARDEN" ? wardenUidsSeen.size : activeWardenCount,
        reps: repCount,
        caretakers: caretakerCount,
      },
      ops: {
        openIncidents,
        pendingAssetRequests,
        approvedAssetRequests,
        pendingIssues,
        upcomingMeetings,
        sharedMeetings,
      },
      blockDetails,
      academicYears: academicYears.slice(0, 6),
    });
  } catch (err) {
    return hostelError(err, "hostel/overview GET");
  }
}
