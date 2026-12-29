"use client";

import { useEffect, useState } from "react";

// The value once it has stopped changing. A search box that queries the server keys its request on
// this, so typing a name makes one request instead of one per letter.
export function useDebouncedValue<T>(value: T, delayMs = 350): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}
