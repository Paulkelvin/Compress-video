export type SupportStatus = "checking" | "ready" | "unsupported";

export interface SupportInfo {
  status: SupportStatus;
  hasSharedArrayBuffer: boolean;
  isCrossOriginIsolated: boolean;
  title: string;
  detail: string;
}

/** Files past this point are where tabs start dying mid-encode. */
export const LARGE_FILE_WARN_BYTES = 1024 * 1024 * 1024;

const CHECKING: SupportInfo = {
  status: "checking",
  hasSharedArrayBuffer: false,
  isCrossOriginIsolated: false,
  title: "",
  detail: "",
};

let cachedSupport: SupportInfo | null = null;

/** Support can't change during a session, so the snapshot is computed once and
 * reused — `useSyncExternalStore` requires a stable reference. */
export function getSupportSnapshot(): SupportInfo {
  cachedSupport ??= checkSupport();
  return cachedSupport;
}

/** The server render has no browser globals to inspect, so it always reports
 * "checking"; the real answer arrives on hydration. */
export function getServerSupportSnapshot(): SupportInfo {
  return CHECKING;
}

/** No-op subscribe: the value never changes after load. */
export function subscribeToSupport(): () => void {
  return () => {};
}

export function checkSupport(): SupportInfo {
  const hasSharedArrayBuffer = typeof SharedArrayBuffer !== "undefined";
  const isCrossOriginIsolated =
    typeof globalThis.crossOriginIsolated === "boolean" ? globalThis.crossOriginIsolated : false;

  if (hasSharedArrayBuffer && isCrossOriginIsolated) {
    return {
      status: "ready",
      hasSharedArrayBuffer,
      isCrossOriginIsolated,
      title: "",
      detail: "",
    };
  }

  if (!hasSharedArrayBuffer) {
    return {
      status: "unsupported",
      hasSharedArrayBuffer,
      isCrossOriginIsolated,
      title: "This browser can't run the compressor",
      detail:
        "Compressing happens on your own device, which needs a browser feature this one doesn't have. Chrome, Edge, Firefox or Safari 16.4 and newer will work. If you're browsing privately or with strict privacy settings, try a normal window.",
    };
  }

  return {
    status: "unsupported",
    hasSharedArrayBuffer,
    isCrossOriginIsolated,
    title: "The page didn't load with the right settings",
    detail:
      "Reload the page to try again. If it keeps happening, the site may be behind a proxy or extension that strips the security headers the compressor needs.",
  };
}
