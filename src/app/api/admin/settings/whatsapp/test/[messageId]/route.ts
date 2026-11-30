export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getMessage, TreeexError } from "@/lib/whatsapp/treeex";

// Super Admin: where a test message is now (GET /v1/messages/{id}): enqueued -> sent -> delivered -> read, or failed
// with WhatsApp's error code.
type Params = { params: Promise<{ messageId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    await requireSuperAdmin();
    const { messageId } = await params;
    try {
      return NextResponse.json({ message: await getMessage(messageId) });
    } catch (e) {
      if (e instanceof TreeexError) return NextResponse.json({ error: `Unable to read the status: ${e.message}` }, { status: e.status === 404 ? 404 : 409 });
      throw e;
    }
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    console.error("[admin/settings/whatsapp/test/[messageId] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
