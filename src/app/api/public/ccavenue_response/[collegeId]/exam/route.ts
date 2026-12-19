export const dynamic = "force-dynamic";

import { handleCcavenueReturn } from "@/lib/payments/returnHandler";

// The exam fee account's return address (lib/payments/returnHandler.ts).
type Params = { params: Promise<{ collegeId: string }> };

export async function POST(request: Request, { params }: Params) {
  return handleCcavenueReturn(request, params, "EXAM");
}
