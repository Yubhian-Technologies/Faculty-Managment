import type { ApprovalStore, SearchOptions, SearchPage, SearchSpec } from "@/lib/approvals";
import { mergePage, clampLimit } from "@/lib/approvals";
import type { PermissionPayload } from "./types";

type Store = ApprovalStore<unknown>;

/**
 * Several specs that together mean "or" (e.g. a HOD owns a request by its section department OR by its year owner).
 * Each is one indexed query for the same cursor; the pages are merged newest first, so the cursor stays correct.
 */
export async function searchAny(store: Store, collegeId: string, specs: readonly SearchSpec[], opts?: SearchOptions): Promise<SearchPage<PermissionPayload>> {
  const limit = clampLimit(opts?.limit);
  if (specs.length === 0) return { items: [], nextBefore: null };
  const pages = await Promise.all(specs.map((s) => store.search<PermissionPayload>(collegeId, s, { limit, before: opts?.before })));
  const merged = mergePage(pages.map((p) => p.items), limit);
  // More behind this page when the merge cut rows off OR any single query still had more to give.
  const more = merged.nextBefore !== null || pages.some((p) => p.nextBefore !== null);
  return { items: merged.items, nextBefore: more && merged.items.length > 0 ? merged.items[merged.items.length - 1].createdAt : null };
}

/** Walks every page of one spec up to `cap` requests - for narrow candidate sets (one student's requests), never a college. */
export async function searchAll(store: Store, collegeId: string, specs: readonly SearchSpec[], cap = 500) {
  const out = new Map<string, Awaited<ReturnType<typeof searchAny>>["items"][number]>();
  let before: string | undefined;
  for (let i = 0; i < 20 && out.size < cap; i++) {
    const page = await searchAny(store, collegeId, specs, { limit: 100, before });
    for (const r of page.items) out.set(r.id, r);
    if (!page.nextBefore) break;
    before = page.nextBefore;
  }
  return Array.from(out.values());
}
