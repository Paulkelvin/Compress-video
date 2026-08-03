"use client";

import { useSyncExternalStore } from "react";

/**
 * Tracks a CSS media query, staying in sync as the viewport or device
 * changes — a phone rotated to landscape, or a window dragged wider.
 *
 * The server has no window to query, so it reports `false`; the real value
 * arrives on hydration, the same "unknown until the client checks" shape as
 * `support.ts` uses for browser capability detection.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
