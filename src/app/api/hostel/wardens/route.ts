export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { HOSTEL_HEAD_ROLES, hostelContext, hostelError } from "@/lib/hostel/http";
import { HostelRefused } from "@/lib/hostel/rules";
import { createWarden, listWardens, setWardenBlocks } from "@/lib/hostel/wardens";

export async function GET(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, HOSTEL_HEAD_ROLES);
    return NextResponse.json({ wardens: await listWardens(db, locationId) });
  } catch (err) { return hostelError(err, "hostel/wardens GET"); }
}

// { name, mobile, email, password?, blockIds, ... } - the Deputy Chief Warden (or Administration) creates a Warden.
export async function POST(request: Request) {
  try {
    const { db, locationId } = await hostelContext(request, HOSTEL_HEAD_ROLES);
    const b = ((await readJsonBody(request)) ?? {}) as {
      name?: string;
      mobile?: string;
      email?: string;
      password?: string;
      blockIds?: string[];
      photoUrl?: string;
      fatherName?: string;
      aadhaar?: string;
      dateOfJoining?: string;
      address?: string;
      spouseGuardianName?: string;
      spouseGuardianPhone?: string;
    };
    const blockIds = Array.isArray(b.blockIds) ? b.blockIds.map(String).filter(Boolean) : [];
    if (blockIds.length === 0) throw new HostelRefused("BAD_INPUT", "Assign at least one hostel block.", 400);
    const uid = await createWarden(
      db,
      locationId,
      {
        name: String(b.name ?? ""),
        mobile: String(b.mobile ?? ""),
        email: String(b.email ?? ""),
        password: b.password !== undefined ? String(b.password) : undefined,
        photoUrl: b.photoUrl ? String(b.photoUrl) : undefined,
        fatherName: b.fatherName ? String(b.fatherName) : undefined,
        aadhaar: b.aadhaar ? String(b.aadhaar) : undefined,
        dateOfJoining: b.dateOfJoining ? String(b.dateOfJoining) : undefined,
        address: b.address ? String(b.address) : undefined,
        spouseGuardianName: b.spouseGuardianName ? String(b.spouseGuardianName) : undefined,
        spouseGuardianPhone: b.spouseGuardianPhone ? String(b.spouseGuardianPhone) : undefined,
      },
      new Date(),
    );
    await setWardenBlocks(db, locationId, uid, blockIds, Date.now());
    return NextResponse.json({ uid }, { status: 201 });
  } catch (err) {
    if (err && typeof err === "object" && (err as { code?: string }).code === "auth/email-already-exists") {
      return NextResponse.json({ error: "An account with this email address already exists." }, { status: 409 });
    }
    return hostelError(err, "hostel/wardens POST");
  }
}
