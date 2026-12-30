"use client";

import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { listRequestsPage, workAs, type ListView } from "./api";

// One list of requests: the page-by-page query ("Load More" follows the cursor the server returned) and the two filters.
// The filters apply to the requests loaded so far - the server pages by date, not by department or status.

export function useRequestList(view: ListView) {
  const [dept, setDept] = useState("");
  const [status, setStatus] = useState("");
  const query = useInfiniteQuery({
    queryKey: ["student-permissions", view, workAs()],
    queryFn: ({ pageParam }) => listRequestsPage(view, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    staleTime: 15_000,
  });

  // A request can sit on two pages when a refresh shifts the cursor, so keep the first copy of each id.
  const requests = useMemo(
    () => (query.data ? Array.from(new Map(query.data.pages.flatMap((p) => p.requests).map((r) => [r.id, r])).values()) : undefined),
    [query.data],
  );
  const departments = useMemo(() => Array.from(new Set((requests ?? []).map((r) => r.scope))).sort(), [requests]);
  const shown = useMemo(
    () => (requests ?? []).filter((r) => (!dept || r.scope === dept) && (!status || r.status === status)),
    [requests, dept, status],
  );

  return {
    requests, shown, departments, dept, setDept, status, setStatus,
    isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch,
    hasNextPage: query.hasNextPage, isFetchingNextPage: query.isFetchingNextPage, fetchNextPage: query.fetchNextPage,
  };
}
