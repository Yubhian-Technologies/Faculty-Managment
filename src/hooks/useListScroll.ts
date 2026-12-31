"use client";

import { useEffect, useRef, useState } from "react";

const keyOf = (listUrl: string) => `fms-scroll:${listUrl}`;

/**
 * Returns a list to the scroll position it was left at, after a visit to one of its own pages (`<list>/...`).
 * Leaving for anywhere else forgets it, so opening the list from the menu starts at the top. Pairs with
 * useListUrlSync: the position is kept per list URL, i.e. per filters and page. `ready` = the rows are on screen.
 */
export function useListScroll(listUrl: string, ready: boolean): void {
  // Read on arrival, before any scroll on the new page overwrites it.
  const [arrival] = useState(() => ({
    url: listUrl,
    top: typeof window === "undefined" ? 0 : Number(sessionStorage.getItem(keyOf(listUrl))) || 0,
  }));
  const done = useRef(false);
  const latestUrl = useRef(listUrl);

  useEffect(() => {
    latestUrl.current = listUrl;
    const listPath = listUrl.split("?")[0];
    const save = () => {
      // Next scrolls the page being opened to the top: that is not the list's position.
      if (window.location.pathname === listPath) sessionStorage.setItem(keyOf(listUrl), String(window.scrollY));
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [listUrl]);

  useEffect(() => () => {
    const listPath = latestUrl.current.split("?")[0];
    const next = window.location.pathname;
    if (next !== listPath && !next.startsWith(`${listPath}/`)) sessionStorage.removeItem(keyOf(latestUrl.current));
  }, []);

  useEffect(() => {
    if (!ready || done.current) return;
    // A different filter or page is a different list: nothing to return to.
    if (arrival.url !== listUrl || arrival.top <= 0) { done.current = true; return; }
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    // The cards above the list may still be drawing, leaving the page too short to reach the position.
    const scroll = () => {
      window.scrollTo(0, arrival.top);
      if (Math.abs(window.scrollY - arrival.top) > 2 && ++tries < 20) timer = setTimeout(scroll, 100);
      else done.current = true;
    };
    scroll();
    return () => clearTimeout(timer);
  }, [ready, listUrl, arrival]);
}
