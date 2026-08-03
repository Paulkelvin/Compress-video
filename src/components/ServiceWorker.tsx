"use client";

import { useEffect } from "react";

/**
 * Registers the offline service worker. Rendered once from the layout.
 *
 * Registration is deliberately quiet: if it fails — unsupported browser,
 * private window, blocked by policy — the app works exactly as before, just
 * without offline support, so there is nothing worth telling the user.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    // Only over HTTPS or localhost; browsers reject registration elsewhere.
    if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    };

    // Wait for load so the worker install never competes with the first paint
    // or with fetching the ffmpeg core.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });

    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
